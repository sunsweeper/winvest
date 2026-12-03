// Payoff estimate from public records. Shared by the server (analysis) and the County tab (display).
// Recorded documents show the ORIGINAL loan amount, never today's balance, so every loan balance here is an
// amortization estimate. The real number only comes from a lender payoff statement.

/** What the AI reads off one clerk document. */
export type DocExtract = {
  readable: boolean;
  doc_kind: string;
  summary: string;
  instrument_date: string | null;
  grantors_or_borrowers: string[];
  grantees_lenders_or_claimants: string[];
  principal_amount: number | null;
  interest_rate_pct: number | null;
  maturity_date: string | null;
  loan_type: string | null;
  claim_amount: number | null;
  references: { file_number: string | null; date: string | null; amount: number | null; description: string }[];
  property_address: string | null;
  legal_description: string | null;
  contacts?: { role: string; name: string; mailing_address: string | null; phone: string | null; email: string | null; fax: string | null }[];
  account_numbers?: string[];
  /** Clerk file number and recording date stamped on the document (newer reads only). */
  recording_number?: string | null;
  recorded_date?: string | null;
};

export type LoanStatus = 'open' | 'no_extra_debt' | 'released' | 'likely_paid_off' | 'not_this_property' | 'unknown';
export type LoanEst = {
  file: string; date: string; lender: string; original: number;
  rate: number; rateSource: 'document' | 'assumed';
  termMonths: number; termSource: 'maturity date' | 'assumed 30 years';
  monthsPaid: number; balance: number; payment: number;
  status?: LoanStatus; reason?: string;
  /** The recorded amount couldn't be read: listed for payoff requests, left out of the totals. */
  amountUnknown?: boolean;
};
export type LienEst = { file: string; date: string; description: string; amount: number | null; status: LoanStatus; reason: string };

export type PayoffEstimate = {
  at: string; by: string;
  loans: LoanEst[];
  liens: LienEst[];
  taxes: { prior: number; current: number; year: string } | null;
  low: number; high: number;
  dealInput: number | null;
  confidence: 'low' | 'medium' | 'high';
  summary: string;
  questions: string[];
  notes: string[];
  docsRead: number; docsTotal: number;
};

// Freddie Mac 30-year fixed, approximate yearly averages. Used only when the document does not state a rate
// (Texas deeds of trust usually don't; the rate is in the note, which is not recorded).
const RATE_BY_YEAR: Record<number, number> = {
  1995: 7.93, 1996: 7.81, 1997: 7.6, 1998: 6.94, 1999: 7.44, 2000: 8.05, 2001: 6.97, 2002: 6.54, 2003: 5.83, 2004: 5.84,
  2005: 5.87, 2006: 6.41, 2007: 6.34, 2008: 6.03, 2009: 5.04, 2010: 4.69, 2011: 4.45, 2012: 3.66, 2013: 3.98,
  2014: 4.17, 2015: 3.85, 2016: 3.65, 2017: 3.99, 2018: 4.54, 2019: 3.94, 2020: 3.11, 2021: 2.96, 2022: 5.34,
  2023: 6.81, 2024: 6.72, 2025: 6.6, 2026: 6.3,
};
export const assumedRate = (year: number) => RATE_BY_YEAR[year] ?? (year < 1995 ? 8 : 6.5);

/** Parse MM/DD/YYYY or YYYY-MM-DD. */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(+m[3], +m[1] - 1, +m[2]);
  return null;
}
const monthsBetween = (a: Date, b: Date) => Math.max(0, (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()));

/** Scheduled balance of a fully amortizing loan after `paid` monthly payments. */
export function amortize(principal: number, ratePct: number, termMonths: number, paid: number) {
  const r = ratePct / 100 / 12;
  const n = Math.max(1, termMonths);
  const k = Math.min(paid, n);
  const payment = r ? principal * r / (1 - Math.pow(1 + r, -n)) : principal / n;
  const balance = r ? principal * Math.pow(1 + r, k) - payment * (Math.pow(1 + r, k) - 1) / r : principal - payment * k;
  return { payment: Math.round(payment), balance: Math.max(0, Math.round(balance)) };
}

/** Estimate today's balance for a deed of trust from what the document (or the clerk index) shows. */
export function estimateLoan(file: string, recorded: string, lender: string, x: DocExtract | undefined, now = new Date()): LoanEst | null {
  const original = x?.principal_amount;
  if (!original || original <= 0) return null;
  const start = parseDate(x?.instrument_date) || parseDate(recorded);
  if (!start) return null;
  const rate = x?.interest_rate_pct && x.interest_rate_pct > 0 && x.interest_rate_pct < 25 ? x.interest_rate_pct : assumedRate(start.getFullYear());
  const mat = parseDate(x?.maturity_date);
  const termFromDoc = mat ? monthsBetween(start, mat) : 0;
  const termMonths = termFromDoc >= 12 && termFromDoc <= 480 ? termFromDoc : 360;
  const monthsPaid = Math.min(termMonths, Math.max(0, monthsBetween(start, now) - 1)); // first payment ~1 month after closing
  const { payment, balance } = amortize(original, rate, termMonths, monthsPaid);
  return {
    file, date: recorded, lender, original, rate,
    rateSource: x?.interest_rate_pct ? 'document' : 'assumed',
    termMonths, termSource: termFromDoc >= 12 && termFromDoc <= 480 ? 'maturity date' : 'assumed 30 years',
    monthsPaid, balance, payment,
  };
}

/** Totals: low counts what is open; high adds items the AI could not settle. */
export function totals(loans: LoanEst[], liens: LienEst[], taxes: PayoffEstimate['taxes']) {
  const tax = taxes ? taxes.prior + taxes.current : 0;
  const open = (s?: LoanStatus) => s === 'open';
  const unsure = (s?: LoanStatus) => s === 'unknown';
  const low = loans.filter(l => open(l.status)).reduce((a, l) => a + l.balance, 0) + liens.filter(l => open(l.status)).reduce((a, l) => a + (l.amount || 0), 0) + tax;
  const high = low + loans.filter(l => unsure(l.status)).reduce((a, l) => a + l.balance, 0) + liens.filter(l => unsure(l.status)).reduce((a, l) => a + (l.amount || 0), 0);
  return { low: Math.round(low), high: Math.round(high) };
}

export const parseMoney = (v: unknown): number | null => {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, ''));
  return isFinite(n) && n > 0 ? n : null;
};
