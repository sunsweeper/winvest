// VA KPI and Jr Acq KPI math (same rules as the previous tracker).
//   Activity numbers (calls, transfers, appointments, offers) come from the daily logs.
//   Contracts / closed deals / net profit come from the Deal Database:
//     contract = deal with a signing date in the period; closed = CLOSED with actual_close_date in the period;
//     net = actual profit + financing profit − deal expenses, before partner split (financing on a deal that is
//     also a WinFin loan is counted in WinFin). Money is only worked out for admins.
//   Weeks run Monday–Sunday. Dates are local YYYY-MM-DD.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;

export const VA_LISTS = ['Untouched', 'Hitlist', 'Ghosting', 'Appointment sets', 'FORECLOSURE', 'Spanish Leads',
  'Unresponsive After Contact', 'Christian Home Leads', 'Warm Lead', 'Long-Term Follow Up'] as string[];
export const MIXED = 'Mixed (older entries)';
export const NO_LIST = 'No list';
export const NO_SOURCE = 'No source';

export function money(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}
const int = (v: unknown) => { const n = parseInt(String(v), 10); return isFinite(n) && n > 0 ? n : 0; };
const round2 = (x: number) => Math.round(x * 100) / 100;
export const ymdOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ymd = (s: unknown) => (s ? String(s).slice(0, 10) : '');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthLabel = (ym: string) => { const [y, m] = ym.split('-'); return `${MONTHS[+m - 1]} ${y}`; };
export function weekStart(d: Date) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }

export interface Period { key: string; from: string | null; to: string | null; label: string }
export function teamPeriod(key: string, today = new Date(), fromStr?: string, toStr?: string): Period {
  const t = today;
  if (key === 'today') { const s = ymdOf(t); return { key, from: s, to: s, label: 'Today' }; }
  if (key === 'week') { const a = weekStart(t), b = new Date(a); b.setDate(b.getDate() + 6); return { key, from: ymdOf(a), to: ymdOf(b), label: 'This week' }; }
  if (key === 'month') return { key, from: ymdOf(new Date(t.getFullYear(), t.getMonth(), 1)), to: ymdOf(new Date(t.getFullYear(), t.getMonth() + 1, 0)), label: 'This month' };
  if (key === 'custom' && fromStr && toStr) return { key, from: fromStr <= toStr ? fromStr : toStr, to: fromStr <= toStr ? toStr : fromStr, label: `${fromStr} → ${toStr}` };
  return { key: 'all', from: null, to: null, label: 'All time' };
}
export const inPeriod = (s: unknown, p?: Period | null) => { const d = ymd(s); if (!d) return false; return (!p || !p.from || d >= p.from) && (!p || !p.to || d <= p.to); };

export const slug = (s: unknown) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const personKey = (name: string) => 'p-' + slug(name);
export function matchList(name: unknown): string { const s = slug(name); if (!s) return ''; return VA_LISTS.find(l => slug(l) === s) || ''; }
export function personFor(roster: Any[], id?: string, name?: string): Any | null {
  const r = roster || [];
  return (id && r.find(p => p.id === id)) || (name && r.find(p => p.id === personKey(name))) || null;
}
export function addPerson(roster: Any[], name: string, role: string) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (!clean || !slug(clean)) return { roster: roster || [], person: null as Any | null, added: false, error: 'Enter a name' };
  const list: Any[] = (roster || []).map(p => ({ ...p, roles: [...(p.roles || [])] }));
  let p: Any | undefined = list.find(x => x.id === personKey(clean));
  if (p) {
    if (role && !p.roles.includes(role)) p.roles.push(role);
    if (p.active === false) p.active = true;
    if (p.archived) { delete p.archived; delete p.archived_at; delete p.archived_roles; }
    return { roster: list, person: p, added: false };
  }
  p = { id: personKey(clean), name: clean, roles: role ? [role] : [], active: true };
  list.push(p);
  return { roster: list, person: p, added: true };
}
export function rosterOptions(roster: Any[], role: string, currentName?: string) {
  const people: { id: string; name: string; old?: boolean }[] = (roster || []).filter(p => p.active !== false && !p.archived && (p.roles || []).includes(role))
    .map(p => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name));
  if (currentName && !people.some(p => p.id === personKey(currentName))) {
    const other = personFor(roster, '', currentName);
    people.push(other ? { id: other.id, name: other.name } : { id: '', name: currentName, old: true });
  }
  return people;
}

// ── VA daily log ──
export interface VaRow { list: string; calls: number; contacts: number; transfers: number; appointments: number }
export function vaRows(e: Any): VaRow[] {
  e = e || {};
  if (Array.isArray(e.by_list) && e.by_list.length) {
    return e.by_list.map((r: Any) => ({ list: matchList(r.list) || (String(r.list || '').trim() ? 'Other: ' + String(r.list).trim() : NO_LIST),
      calls: int(r.calls), contacts: int(r.contacts), transfers: int(r.transfers), appointments: int(r.appointments) }));
  }
  const names = String(e.lists || '').split(',').map(s => s.trim()).filter(Boolean);
  const list = names.length > 1 ? MIXED : names.length === 1 ? (matchList(names[0]) || 'Other: ' + names[0]) : NO_LIST;
  return [{ list, calls: int(e.calls), contacts: int(e.contacts), transfers: int(e.warm_transfers), appointments: int(e.appointments) }];
}
export function vaTotals(e: Any) {
  const t = { calls: 0, contacts: 0, transfers: 0, appointments: 0 };
  vaRows(e).forEach(r => { t.calls += r.calls; t.contacts += r.contacts; t.transfers += r.transfers; t.appointments += r.appointments; });
  return t;
}
export const parseKey = (k: string) => { const i = String(k).indexOf('::'); return i < 0 ? { date: String(k), name: '' } : { date: k.slice(0, i), name: k.slice(i + 2) }; };
export const makeKey = (date: string, name: string) => date + '::' + (name || '');
export interface LogEntry { key: string | null; date: string; name: string; personId: string; e: Any; transfers?: Any[]; transfersOnly?: boolean }
export function vaEntries(log: Record<string, Any>, roster: Any[], nameField = 'va_name'): LogEntry[] {
  return Object.entries(log || {}).map(([key, e]) => {
    const k = parseKey(key), name = (e && e[nameField]) || k.name;
    const p = personFor(roster, e && (e.va_id || e.rep_id), name);
    return { key, date: k.date, name: p ? p.name : name, personId: p ? p.id : 'name:' + slug(name), e: e || {} };
  });
}

// ── deals ──
const isClosedIn = (d: Any, p: Period) => d.stage === 'CLOSED' && (!p || !p.from ? true : inPeriod(d.actual_close_date, p));
const isSignedIn = (d: Any, p: Period) => !!d.signing_date && (!p || !p.from ? true : inPeriod(d.signing_date, p));
export function dealNet(d: Any, linked: boolean) {
  const exp = (d.expenses || []).reduce((s: number, x: Any) => s + money(x && x.amount), 0);
  return money(d.actual_profit) + (linked ? 0 : money(d.financing_profit)) - exp;
}
function dealVaInfo(d: Any, tById: Map<string, Any>, tByDeal: Map<string, Any>, roster: Any[]) {
  const t = (d.transfer_id && tById.get(String(d.transfer_id))) || tByDeal.get(String(d.id)) || null;
  const vaId = d.va_id || (t && t.va_id) || '';
  const vaName = (t && t.va_name) || '';
  const p = personFor(roster, vaId, vaName);
  const list = t ? (matchList(t.list) || (String(t.list || '').trim() ? 'Other: ' + String(t.list).trim() : NO_LIST)) : NO_LIST;
  return { personId: p ? p.id : vaId ? vaId : vaName ? 'name:' + slug(vaName) : '', list, fromVa: !!(vaId || vaName) };
}
const rate = (a: number, b: number) => (b > 0 ? a / b : null);
const blankVa = () => ({ calls: 0, contacts: 0, transfers: 0, appointments: 0, contracts: 0, closed: 0, days: 0 });

export function vaSummary(input: { vaKpi: Record<string, Any>; deals: Any[]; transfers: Any[]; roster: Any[]; loans?: Any[]; period?: Period; money?: boolean; person?: string; list?: string }) {
  const p = input.period || teamPeriod('all');
  const roster = input.roster || [], withMoney = !!input.money;
  const onlyPerson = input.person || '', onlyList = input.list || '';
  const linked = new Set((input.loans || []).map(l => l && l.deal_id).filter(Boolean).map(String));
  const transfers = input.transfers || [];
  const tById = new Map(transfers.map(t => [String(t.id), t]));
  const tByDeal = new Map(transfers.filter(t => t.deal_id).map(t => [String(t.deal_id), t]));
  const people = new Map<string, Any>(), lists = new Map<string, Any>();
  const personRow = (id: string, name: string) => { if (!people.has(id)) people.set(id, { id, name, ...blankVa(), net: 0 }); return people.get(id) as Any; };
  const listRow = (name: string) => { if (!lists.has(name)) lists.set(name, { list: name, ...blankVa(), net: 0 }); return lists.get(name) as Any; };
  vaEntries(input.vaKpi, roster, 'va_name').forEach(x => {
    if (!inPeriod(x.date, p) || (onlyPerson && x.personId !== onlyPerson)) return;
    const rows = vaRows(x.e).filter(r => !onlyList || r.list === onlyList);
    if (!rows.length) return;
    const pr = personRow(x.personId, x.name); pr.days++;
    rows.forEach(r => { const lr = listRow(r.list); for (const f of ['calls', 'contacts', 'transfers', 'appointments'] as const) { pr[f] += r[f]; lr[f] += r[f]; } });
  });
  (input.deals || []).forEach(d => {
    if (!d) return;
    const info = dealVaInfo(d, tById, tByDeal, roster);
    if (!info.fromVa || (onlyPerson && info.personId !== onlyPerson) || (onlyList && info.list !== onlyList)) return;
    const signed = isSignedIn(d, p), closed = isClosedIn(d, p);
    if (!signed && !closed) return;
    const per = personFor(roster, info.personId, '');
    const pr = personRow(info.personId, per ? per.name : (info.personId.startsWith('name:') ? info.personId.slice(5) : info.personId));
    const lr = listRow(info.list);
    if (signed) { pr.contracts++; lr.contracts++; }
    if (closed) { pr.closed++; lr.closed++; if (withMoney) { const n = dealNet(d, linked.has(String(d.id))); pr.net += n; lr.net += n; } }
  });
  const finish = (r: Any) => { const out: Any = { ...r, rates: { callsToTransfer: rate(r.transfers, r.calls), transferToAppt: rate(r.appointments, r.transfers), transferToContract: rate(r.contracts, r.transfers), transferToClosed: rate(r.closed, r.transfers) } }; if (withMoney) out.net = round2(r.net); else delete out.net; return out; };
  const total: Any = { ...blankVa(), net: 0 };
  people.forEach(r => { for (const f of ['calls', 'contacts', 'transfers', 'appointments', 'contracts', 'closed', 'days', 'net']) total[f] += r[f]; });
  const order = (name: string) => { const i = (VA_LISTS as readonly string[]).indexOf(name); return i >= 0 ? i : name === MIXED ? 90 : name === NO_LIST ? 99 : 50; };
  return {
    period: p,
    people: [...people.values()].map(finish).sort((a, b) => b.transfers - a.transfers || b.calls - a.calls || a.name.localeCompare(b.name)),
    lists: [...lists.values()].map(finish).sort((a, b) => order(a.list) - order(b.list) || a.list.localeCompare(b.list)),
    total: finish(total),
  };
}

// ── Jr Acq daily log: three generations of entries, read so every number keeps its meaning ──
const isRebuiltForm = (e: Any) => !e.form && 'contacts' in e;
export function acqTotals(e: Any) {
  e = e || {};
  return {
    processCalls: isRebuiltForm(e) ? int(e.contacts) : int(e.process_calls),
    offers: int(e.offers_made),
    reportedUC: int(e.under_contract),
    dials: isRebuiltForm(e) ? int(e.process_calls) : int(e.dials), appointments: int(e.appointments),
    opps: int(e.opps_presented), typedClosed: int(e.deals_closed),
  };
}
const blankAcq = () => ({ processCalls: 0, offers: 0, contracts: 0, closed: 0, days: 0 });
const sourceName = (d: Any, sources: Any[]) => {
  const s = d.lead_source_id && (sources || []).find(x => x.id === d.lead_source_id);
  return (s && s.name) || String(d.lead_source || '').trim() || NO_SOURCE;
};
export function acqSummary(input: { acqKpi: Record<string, Any>; deals: Any[]; roster: Any[]; sources: Any[]; loans?: Any[]; period?: Period; money?: boolean; person?: string; source?: string }) {
  const p = input.period || teamPeriod('all');
  const roster = input.roster || [], sources = input.sources || [], withMoney = !!input.money;
  const onlyPerson = input.person || '', onlySource = input.source || '';
  const linked = new Set((input.loans || []).map(l => l && l.deal_id).filter(Boolean).map(String));
  const people = new Map<string, Any>(), bySource = new Map<string, Any>();
  const personRow = (id: string, name: string) => { if (!people.has(id)) people.set(id, { id, name, ...blankAcq(), net: 0 }); return people.get(id) as Any; };
  const srcRow = (name: string) => { if (!bySource.has(name)) bySource.set(name, { source: name, ...blankAcq(), net: 0 }); return bySource.get(name) as Any; };
  if (!onlySource) vaEntries(input.acqKpi, roster, 'rep_name').forEach(x => {
    if (!inPeriod(x.date, p) || (onlyPerson && x.personId !== onlyPerson)) return;
    const t = acqTotals(x.e), pr = personRow(x.personId, x.name);
    pr.days++; pr.processCalls += t.processCalls; pr.offers += t.offers;
  });
  (input.deals || []).forEach(d => {
    if (!d) return;
    const per = personFor(roster, d.acq_rep_id, d.acquisition);
    const name = per ? per.name : String(d.acquisition || '').trim();
    if (!name) return;
    const id = per ? per.id : 'name:' + slug(name);
    const src = sourceName(d, sources);
    if ((onlyPerson && id !== onlyPerson) || (onlySource && src !== onlySource)) return;
    const signed = isSignedIn(d, p), closed = isClosedIn(d, p);
    if (!signed && !closed) return;
    const pr = personRow(id, name), sr = srcRow(src);
    if (signed) { pr.contracts++; sr.contracts++; }
    if (closed) { pr.closed++; sr.closed++; if (withMoney) { const n = dealNet(d, linked.has(String(d.id))); pr.net += n; sr.net += n; } }
  });
  const finish = (r: Any) => { const out: Any = { ...r, rates: { callsToOffer: rate(r.offers, r.processCalls), offerToContract: rate(r.contracts, r.offers), contractToClosed: rate(r.closed, r.contracts) } }; if (withMoney) out.net = round2(r.net); else delete out.net; return out; };
  const total: Any = { ...blankAcq(), net: 0 };
  people.forEach(r => { for (const f of ['processCalls', 'offers', 'contracts', 'closed', 'days', 'net']) total[f] += r[f]; });
  const srcTotal: Any = { source: undefined, ...blankAcq(), net: 0 };
  bySource.forEach(r => { for (const f of ['contracts', 'closed', 'net']) srcTotal[f] += r[f]; });
  return {
    period: p,
    people: [...people.values()].map(finish).sort((a, b) => b.closed - a.closed || b.contracts - a.contracts || b.offers - a.offers || b.processCalls - a.processCalls || a.name.localeCompare(b.name)),
    sources: [...bySource.values()].map(finish).sort((a, b) => (Number(a.source === NO_SOURCE) - Number(b.source === NO_SOURCE)) || b.contracts - a.contracts || b.closed - a.closed || a.source.localeCompare(b.source)),
    sourceTotal: finish(srcTotal),
    total: finish(total),
  };
}

// ── Transfer records ↔ the VA's day ──
export function transferDay(t: Any): string {
  const s = String((t && t.transferred_at) || '');
  if (/(Z|[+-]\d\d:\d\d)$/.test(s)) { const d = new Date(s); return isNaN(+d) ? s.slice(0, 10) : ymdOf(d); }
  return s.slice(0, 10);
}
export const personIdFor = (roster: Any[], id?: string, name?: string) => { const p = personFor(roster, id, name); return p ? p.id : name ? 'name:' + slug(name) : (id || 'name:'); };
const isObjT = (t: unknown): t is Any => !!t && typeof t === 'object' && !Array.isArray(t);
export function transfersByDay(transfers: Any[], roster: Any[]) {
  const m = new Map<string, Any[]>();
  (transfers || []).filter(isObjT).forEach(t => {
    const k = transferDay(t) + '|' + personIdFor(roster, t.va_id, t.va_name);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(t);
  });
  m.forEach(list => list.sort((a, b) => String(a.transferred_at || '').localeCompare(String(b.transferred_at || ''))));
  return m;
}
export const dayTransfers = (transfers: Any[], roster: Any[], date: string, personId: string) => transfersByDay(transfers, roster).get(date + '|' + personId) || [];
/** The lead rows of one Daily VA Activity form → transfer records to save (new or changed only). Converted records never change. */
export function dayLeadChanges(transfers: Any[], leads: Any[], ctx: { vaId: string; vaName: string; date: string; sourceId: string; newId: () => string }) {
  const byId = new Map((transfers || []).filter(isObjT).map(t => [String(t.id), t]));
  const out: Any[] = [];
  let added = 0, updated = 0;
  const clean = (v: unknown) => String(v == null ? '' : v).trim();
  for (const l of leads || []) {
    if (!l) continue;
    const fields = { seller_name: clean(l.seller_name), phone: clean(l.phone), address: clean(l.address), list: clean(l.list), notes: clean(l.notes), appointment_set: !!l.appointment_set };
    if (l.id && byId.has(String(l.id))) {
      const t0 = byId.get(String(l.id))!;
      if (t0.deal_id) continue;
      const t: Any = { ...t0, ...fields };
      if (t.outcome === 'pending' && fields.appointment_set) t.outcome = 'appointment';
      else if (t.outcome === 'appointment' && !fields.appointment_set) t.outcome = 'pending';
      if (ctx.date && transferDay(t) !== ctx.date) t.transferred_at = ctx.date + 'T12:00:00';
      if (ctx.vaId && t.va_id !== ctx.vaId) { t.va_id = ctx.vaId; t.va_name = ctx.vaName || t.va_name; }
      if (JSON.stringify(t) !== JSON.stringify(t0)) { out.push(t); updated++; }
      continue;
    }
    if (!fields.seller_name && !fields.phone && !fields.address) continue;
    out.push({ id: ctx.newId(), va_id: ctx.vaId || '', va_name: ctx.vaName || '', transferred_at: ctx.date + 'T12:00:00',
      ...fields, lead_source_id: ctx.sourceId || '', appointment_at: '', outcome: fields.appointment_set ? 'appointment' : 'pending', deal_id: '' });
    added++;
  }
  return { changed: out, added, updated };
}
export function unmigratedDayLeads(key: string, entry: Any, transfers: Any[]) {
  const ids = new Set((transfers || []).filter(isObjT).map(t => String(t.id)));
  return ((entry && entry.warm_transfer_leads) || []).filter((l: Any, n: number) => l && (l.name || l.phone || l.address)
    && !ids.has(String(l.id || ('wt-' + slug(key) + '-' + n))));
}

// ── Daily logs grouped by month, newest first ──
export interface MonthGroup { month: string; label: string; entries: LogEntry[]; totals: Any; days: number; transfersOnly: number; leads: number }
export function logsByMonth(log: Record<string, Any>, roster: Any[], kind: 'va' | 'acq', f: { person?: string; list?: string; from?: string; to?: string }, transfers?: Any[]): MonthGroup[] {
  let entries = vaEntries(log, roster, kind === 'acq' ? 'rep_name' : 'va_name')
    .filter(x => (!f.person || x.personId === f.person) && (!f.from || x.date >= f.from) && (!f.to || x.date <= f.to));
  if (kind !== 'acq' && transfers) {
    const byDay = transfersByDay(transfers, roster);
    const seen = new Set<string>();
    entries.forEach(x => { const k = x.date + '|' + x.personId; x.transfers = byDay.get(k) || []; seen.add(k); });
    byDay.forEach((ts, k) => {
      if (seen.has(k)) return;
      const date = k.slice(0, k.indexOf('|')), personId = k.slice(k.indexOf('|') + 1);
      if ((f.person && personId !== f.person) || (f.from && date < f.from) || (f.to && date > f.to)) return;
      const p = personFor(roster, personId, '');
      entries.push({ key: null, date, name: p ? p.name : (ts[0].va_name || ''), personId, e: {}, transfers: ts, transfersOnly: true });
    });
  }
  entries = entries.filter(x => kind === 'acq' || !f.list
    || (!x.transfersOnly && vaRows(x.e).some(r => r.list === f.list))
    || (x.transfers || []).some(t => (matchList(t.list) || t.list) === f.list))
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
  const months = new Map<string, MonthGroup>();
  entries.forEach(x => {
    const m = /^\d{4}-\d{2}/.test(x.date) ? x.date.slice(0, 7) : 'undated';
    if (!months.has(m)) months.set(m, { month: m, label: m === 'undated' ? 'No date' : monthLabel(m), entries: [], totals: {}, days: 0, transfersOnly: 0, leads: 0 });
    months.get(m)!.entries.push(x);
  });
  months.forEach(g => {
    const t: Any = {};
    g.entries.filter(x => !x.transfersOnly).forEach(x => { const s: Any = kind === 'acq' ? acqTotals(x.e) : vaTotals(x.e); Object.keys(s).forEach(k => { t[k] = (t[k] || 0) + s[k]; }); });
    g.totals = t; g.days = g.entries.filter(x => !x.transfersOnly).length;
    g.transfersOnly = g.entries.length - g.days;
    g.leads = g.entries.reduce((a, x) => a + (x.transfers || []).length, 0);
  });
  return [...months.values()];
}

// ── Duplicate check and converting a transfer to a deal ──
const digits = (s: unknown) => String(s || '').replace(/\D/g, '').slice(-10);
export function findDuplicates(fields: Any, transfers: Any[], deals: Any[]) {
  const ph = digits(fields.phone), ad = slug(fields.address);
  const hit = (x: Any) => (ph && ph.length >= 7 && digits(x.phone) === ph) || (ad && ad.length > 4 && slug(x.address) === ad);
  return { transfers: (transfers || []).filter(hit), deals: (deals || []).filter(hit) };
}
export function dealFromTransfer(t: Any, o: { id: string; now: string; sourceName: string; by: string }) {
  const stage = t.appointment_set ? 'APPOINTMENT' : 'OPPORTUNITY';
  return {
    id: o.id, stage, address: t.address, seller_name: t.seller_name, phone: t.phone,
    lead_source: o.sourceName || '', lead_source_id: t.lead_source_id || '', va_id: t.va_id || '', transfer_id: t.id,
    acq_rep_id: '', acquisition: '', notes: t.notes ? `From VA transfer: ${t.notes}` : '',
    created_at: o.now, updated_at: o.now, stage_history: [{ stage, at: o.now, by: o.by || '' }],
  };
}
export const pct = (x: number | null | undefined) => (x === null || x === undefined ? '—' : (x > 0 && x < 0.1 ? (x * 100).toFixed(1) : Math.round(x * 100)) + '%');
export function fmtVaDate(s: string) { if (!s) return ''; const [y, m, d] = s.split('-'); const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return `${mo[parseInt(m, 10) - 1]} ${parseInt(d, 10)}, ${y}`; }

// ═════════ Team roster & lead sources (port of the old deal-model.js roster helpers) ═════════
export const ROLES = ['VA', 'ACQ', 'TC', 'DISPO', 'MANAGER'];
export const ROLE_LABELS: Record<string, string> = { VA: 'VA', ACQ: 'Jr Acq / Acquisition', TC: 'TC', DISPO: 'Dispo', MANAGER: 'Manager / Owner' };
export const NO_ELIGIBLE_MSG = 'No active team members with this role';
export const notCurrentLabel = (name: string) => `${name} (not current)`;
export const sourceKey = (name: string) => 'src-' + slug(name);
export const findPersonByName = (roster: Any[], name: string) => (roster || []).find(p => p.id === personKey(name));
export function findSource(sources: Any[], name: string): Any | null {
  const s = slug(name);
  if (!s) return null;
  return (sources || []).find(x => slug(x.name) === s || (x.aliases || []).some((a: string) => slug(a) === s)) || null;
}
const DEAL_PERSON_IDS = ['acq_rep_id', 'dispo_rep_id', 'tc_id', 'manager_id', 'next_task_owner_id', 'va_id'];
/** Where a person is used (deals, transfers, daily logs, loans, monthly reports) */
export function personReferences(person: Any, data: { deals?: Any[]; transfers?: Any[]; vaKpi?: Record<string, Any>; acqKpi?: Record<string, Any>; winfin?: Any[]; monthly?: Record<string, Any> }) {
  const id = person && person.id, key = person && personKey(person.name);
  const isMe = (v: unknown) => { const s = String(v || '').trim(); return !!s && (s === id || personKey(s) === key); };
  const refs: { label: string; count: number }[] = [];
  const count = (label: string, n: number) => { if (n) refs.push({ label, count: n }); };
  const deals = data.deals || [];
  count('deals', deals.filter(d => d && (isMe(d.acquisition) || DEAL_PERSON_IDS.some(f => isMe(d[f])) || (d.intake && isMe(d.intake.acquisition_rep_id)))).length);
  count('VA transfers', (data.transfers || []).filter(t => t && (isMe(t.va_id) || isMe(t.va_name))).length);
  const logs = (o?: Record<string, Any>) => Object.entries(o || {});
  count('VA daily logs', logs(data.vaKpi).filter(([k, v]) => isMe(k.split('::')[1]) || (v && (isMe(v.va_name) || isMe(v.va_id)))).length);
  count('Jr Acq daily logs', logs(data.acqKpi).filter(([k, v]) => isMe(k.split('::')[1]) || (v && (isMe(v.rep_name) || isMe(v.rep_id)))).length);
  count('WinFin loans', (data.winfin || []).filter(l => l && Object.values(l).some(v => typeof v === 'string' && isMe(v))).length);
  let monthly = 0;
  Object.entries(data.monthly || {}).forEach(([k, m]) => {
    if (!/^\d{4}-\d{2}$/.test(k) || !m) return;
    const names = [...((m.operations && m.operations.salary_entries) || []).map((e: Any) => e && e.name), ...(m.payouts || []).map((e: Any) => e && e.name)];
    if (names.some(isMe)) monthly++;
  });
  count('monthly reports', monthly);
  return refs;
}
/** Keep the record (old deals keep the name) but take the person out of everything new */
export const archivePerson = (p: Any, now: string): Any => ({ ...p, active: false, roles: [], archived: true, archived_at: now,
  archived_roles: (p.roles || []).length ? [...p.roles] : (p.archived_roles || []) });
export function restorePerson(p: Any, now: string): Any {
  const { archived, archived_at, archived_roles, ...rest } = p; void archived; void archived_at;
  return { ...rest, active: true, roles: [...(archived_roles || [])], restored_at: now };
}
