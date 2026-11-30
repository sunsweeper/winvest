// Recurring monthly System & Software payments. A rule:
//   { id, name, vendor, start: 'YYYY-MM', stop: '' | 'YYYY-MM' (first month WITHOUT it), amounts: [{ from, amount }], created_at, updated_at }
// Each month gets a SNAPSHOT copy in operations.system_entries ({ name, amount, note, vendor, recurring_id }) and
// never reads the rule again, so every payment counts once. Removing a copy from one month records its id in that
// month's recurring_skipped list so "Add missing" never brings it back.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
export interface RecurringRule { id: string; name: string; vendor: string; start: string; stop: string; amounts: { from: string; amount: number }[]; created_at: string; updated_at: string }

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
export const okMonth = (m: unknown) => YM.test(String(m || ''));
const money = (v: unknown) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? Math.round(n * 100) / 100 : 0; };
export const nextMonth = (m: string) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };

export function newRule(f: { name?: string; vendor?: string; start?: string; amount?: unknown }, id: string, now: string): RecurringRule {
  if (!String(f.name || '').trim()) throw new Error('Enter the expense name');
  if (!okMonth(f.start)) throw new Error('Start month must be YYYY-MM');
  return { id, name: String(f.name).trim(), vendor: String(f.vendor || '').trim(), start: f.start!, stop: '',
    amounts: [{ from: f.start!, amount: money(f.amount) }], created_at: now, updated_at: now };
}
/** The amount in force for a month (latest change on or before it) */
export function amountFor(rule: RecurringRule, month: string) {
  const a = (rule.amounts || []).filter(x => x.from <= month).sort((x, y) => x.from.localeCompare(y.from));
  return a.length ? a[a.length - 1].amount : 0;
}
export const appliesTo = (rule: RecurringRule, month: string) => !!rule && okMonth(month) && month >= rule.start && (!rule.stop || month < rule.stop);
export function status(rule: RecurringRule, currentMonth: string) {
  if (!rule.stop) return 'active';
  return currentMonth && currentMonth < rule.stop ? 'stops ' + rule.stop : 'stopped';
}
export const snapshot = (rule: RecurringRule, month: string) => ({ name: rule.name, amount: amountFor(rule, month), note: '', vendor: rule.vendor || '', recurring_id: rule.id });
const presentIds = (m: Any) => new Set(((m && m.operations && m.operations.system_entries) || []).map((e: Any) => e && e.recurring_id).filter(Boolean));
const skippedIds = (m: Any) => new Set((m && m.recurring_skipped) || []);
export function missingFor(rules: RecurringRule[], monthData: Any, month: string) {
  const have = presentIds(monthData), skip = skippedIds(monthData);
  return (rules || []).filter(r => appliesTo(r, month) && !have.has(r.id) && !skip.has(r.id));
}
export const fillNew = (rules: RecurringRule[], month: string) => (rules || []).filter(r => appliesTo(r, month)).map(r => snapshot(r, month));
export function addMissing(monthData: Any, rules: RecurringRule[], month: string) {
  const add = missingFor(rules, monthData, month).map(r => snapshot(r, month));
  const md = monthData || {}, ops = md.operations || {};
  const cur = Array.isArray(ops.system_entries) ? ops.system_entries : [];
  return { month: { ...md, operations: { ...ops, system_entries: [...cur, ...add] } }, added: add };
}
/** Change the amount from `effective` on (earlier months keep theirs); name and vendor apply to future copies */
export function changeFuture(rule: RecurringRule, f: { name?: string; vendor?: string; amount?: unknown }, effective: string, now: string): RecurringRule {
  if (!okMonth(effective)) throw new Error('Effective month must be YYYY-MM');
  const amounts = (rule.amounts || []).filter(a => a.from !== effective);
  if (f.amount !== undefined) amounts.push({ from: effective, amount: money(f.amount) });
  amounts.sort((a, b) => a.from.localeCompare(b.from));
  return { ...rule, name: String(f.name || rule.name).trim(), vendor: f.vendor !== undefined ? String(f.vendor).trim() : rule.vendor, amounts, updated_at: now };
}
export function stop(rule: RecurringRule, month: string, now: string): RecurringRule {
  if (!okMonth(month)) throw new Error('Stop month must be YYYY-MM');
  if (month <= rule.start) throw new Error('The stop month must be after the start month (' + rule.start + ')');
  return { ...rule, stop: month, updated_at: now };
}
export const resume = (rule: RecurringRule, now: string): RecurringRule => ({ ...rule, stop: '', updated_at: now });
