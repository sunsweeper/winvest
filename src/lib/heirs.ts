// Heirs / family members on a deal: who they are, their share of the proceeds, and the documents
// each one has to sign. Stored on the deal record itself (deal.data.heirs), so change history,
// live updates and the JSON backup cover it with no extra tables. Signed copies are files in the
// private "heir-docs" storage bucket; the deal only keeps the file's path.
import type { Deal } from './dealModel';

export interface HeirDoc {
  id: string;
  name: string;
  signed: boolean;
  signed_date?: string;      // YYYY-MM-DD
  file_path?: string;        // path in the heir-docs bucket
  file_name?: string;        // original file name, for display
}

export interface Heir {
  id: string;
  name: string;
  relationship?: string;
  mail_street?: string;
  mail_city?: string;
  mail_state?: string;
  mail_zip?: string;
  phone?: string;
  email?: string;
  percent?: string;          // percent of proceeds, kept as typed ("33.33")
  notes?: string;
  docs: HeirDoc[];
}

export const HEIR_BUCKET = 'heir-docs';

/** Documents heirs commonly sign; offered as suggestions, any name can be typed. */
export const HEIR_DOC_SUGGESTIONS = [
  'Purchase Agreement',
  'Affidavit of Heirship',
  'Warranty Deed',
  'Special Warranty Deed',
  'Small Estate Affidavit',
  'Power of Attorney',
  'Seller Authorization',
  'Closing Disclosure / Settlement Statement',
  'W-9',
  'ID Copy',
];

export const RELATIONSHIPS = ['Son', 'Daughter', 'Spouse', 'Brother', 'Sister', 'Grandchild', 'Niece', 'Nephew', 'Parent', 'Executor', 'Other'];

export const newHeirId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function heirsOf(d: Deal): Heir[] {
  const h = d.heirs;
  if (!Array.isArray(h)) return [];
  return h.filter(x => x && typeof x === 'object').map(x => {
    const o = x as Heir;
    return { ...o, docs: Array.isArray(o.docs) ? o.docs : [] };
  });
}

const n = (v: unknown) => {
  if (v == null || String(v).trim() === '') return null;
  const x = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(x) ? x : null;
};

export const pct = (h: Heir) => n(h.percent);

/** Sum of the heirs' percentages, rounded to 2 decimals. */
export function percentTotal(heirs: Heir[]) {
  return Math.round(heirs.reduce((s, h) => s + (pct(h) ?? 0), 0) * 100) / 100;
}

/** True when the shares add up to 100% (within a hundredth, so 33.33 × 3 counts). */
export const percentOk = (heirs: Heir[]) => Math.abs(percentTotal(heirs) - 100) < 0.015;

/** Default seller closing costs when none is typed: 2% of the contract price (Texas seller side without agent
 *  commissions: owner's title policy, half the escrow fee, recording, releases). An estimate; title's settlement
 *  statement is the real number. */
export const DEFAULT_CLOSING_PCT = 2;

/** The county payoff estimate (County tab), when there is one: high = every open and unclear loan, lien and tax. */
export type PayoffLite = { low: number; high: number; at?: string; confidence?: string; addr?: string } | null | undefined;

export interface ProceedsBasis {
  price: number;
  payoff: number;
  payoffFrom: 'county' | 'mortgage' | 'none';
  closing: number;
  closingFrom: 'typed' | 'default';
}

/** Proceeds to split among the heirs. The amount typed on the Heirs tab wins (from title's settlement statement).
 *  Otherwise an estimate: contract price − everything owed against the house − seller closing costs, where
 *  "everything owed" is the County tab's payoff estimate (its high end: open and unclear loans, liens and taxes),
 *  or the mortgage balance typed on the deal when there is no county estimate. */
export function heirProceeds(d: Deal, payoff?: PayoffLite): { amount: number | null; estimated: boolean; basis: ProceedsBasis | null } {
  const typed = n(d.heir_proceeds);
  if (typed !== null) return { amount: typed, estimated: false, basis: null };
  const price = n(d.contract_price);
  if (price === null) return { amount: null, estimated: true, basis: null };
  const mb = n(d.mortgage_balance);
  const hasCounty = !!payoff && Number.isFinite(payoff.high);
  const owed = hasCounty ? payoff!.high : (mb ?? 0);
  const cTyped = n(d.heir_closing_costs);
  const closing = cTyped !== null ? cTyped : Math.round(price * DEFAULT_CLOSING_PCT) / 100;
  const basis: ProceedsBasis = {
    price, payoff: owed, payoffFrom: hasCounty ? 'county' : mb !== null ? 'mortgage' : 'none',
    closing, closingFrom: cTyped !== null ? 'typed' : 'default',
  };
  return { amount: Math.max(0, price - owed - closing), estimated: true, basis };
}

/** Signature progress across every heir's documents. */
export function signatureProgress(d: Deal) {
  const heirs = heirsOf(d);
  let total = 0, signed = 0, heirsDone = 0;
  for (const h of heirs) {
    const s = h.docs.filter(x => x.signed).length;
    total += h.docs.length; signed += s;
    if (h.docs.length && s === h.docs.length) heirsDone++;
  }
  return { heirs: heirs.length, total, signed, heirsDone };
}

/** What's missing on an heir (name, mailing address, share). Empty when complete. */
export function missingFields(h: Heir): string[] {
  const out: string[] = [];
  if (!String(h.name || '').trim()) out.push('name');
  if (!['mail_street', 'mail_city', 'mail_state', 'mail_zip'].every(k => String(h[k as keyof Heir] || '').trim())) out.push('mailing address');
  const p = pct(h);
  if (p === null || p < 0 || p > 100) out.push('% of proceeds');
  return out;
}

/** One line per incomplete heir, or [] when every heir has the required fields. */
export function heirProblems(d: Deal): string[] {
  return heirsOf(d).map((h, i) => {
    const m = missingFields(h);
    return m.length ? `${String(h.name || '').trim() || `Heir ${i + 1}`}: enter ${m.join(', ')}` : '';
  }).filter(Boolean);
}

export const mailingLine = (h: Heir) =>
  [h.mail_street, [h.mail_city, [h.mail_state, h.mail_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(', ');

/** Storage path for a signed copy: deal / heir / document / time-file. */
export function signedCopyPath(dealId: string, heirId: string, docId: string, fileName: string) {
  const safe = fileName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80) || 'file';
  return `${dealId}/${heirId}/${docId}/${Date.now()}-${safe}`;
}
