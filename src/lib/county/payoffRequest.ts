// Drafts a "final payoff request" to a lender or lienholder from what the AI read off the recorded document.
// Nothing is sent automatically: staff review the draft, attach the seller's signed authorization, and send it themselves.
import type { CountyResult } from './fetchers';
import type { DocExtract } from './payoff';

export type PayoffRequestDraft = {
  file: string;
  holder: string;
  to: string;            // email found in the document, or ''
  fax: string;
  mail: string;
  phone: string;
  accounts: string[];
  subject: string;
  body: string;
  authText: string;      // seller authorization letter to sign and attach
  missing: string[];     // what we could not find
};
export type SentLog = { at: string; by: string; to: string; via: string; file: string };

const money = (n: number | null | undefined) => (n ? '$' + Math.round(n).toLocaleString('en-US') : '');
const usDate = (d: Date) => d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });

export function buildPayoffRequest(opts: {
  file: string; res: CountyResult; x?: DocExtract; deal: Record<string, unknown>;
  me: { name: string; email: string }; company?: string; kind: 'loan' | 'lien'; holderFallback?: string; original?: number | null;
}): PayoffRequestDraft {
  const { file, res, x, deal, me } = opts;
  const company = opts.company || 'Winvestment LLC';
  const doc = res.clerk?.docs.find(d => d.file === file);
  const contacts = x?.contacts || [];
  // Prefer the party that holds the debt (lender, servicer, lienholder, claimant) and has a way to reach them.
  const score = (c: (typeof contacts)[number]) =>
    (/servic/i.test(c.role) ? 4 : /lender|beneficiar|lien|claimant|creditor|association|plaintiff|holder/i.test(c.role) ? 3 : /attorney|counsel|trustee/i.test(c.role) ? 2 : /return/i.test(c.role) ? 1 : 0)
    + (c.email ? 3 : 0) + (c.fax ? 1 : 0) + (c.mailing_address ? 1 : 0);
  const best = [...contacts].sort((a, b) => score(b) - score(a))[0];
  const holder = best?.name || x?.grantees_lenders_or_claimants?.[0] || opts.holderFallback || doc?.grantees.join('; ') || 'Lienholder';
  // Only the selected holder's own details: never borrow another party's email (e.g. a recording agent),
  // or the seller's account details and authorization would go to the wrong place.
  const email = best?.email || '';
  const fax = best?.fax || '';
  const phone = best?.phone || '';
  const mail = best?.mailing_address || '';
  const accounts = x?.account_numbers || [];
  const borrowers = (x?.grantors_or_borrowers?.length ? x.grantors_or_borrowers : doc?.grantors || []).join(', ') || String(deal.seller_name || '');
  const address = res.situs || String(deal.address || '');
  const legal = res.legal.join(' ');
  const closing = String(deal.closing_date || '');
  const good = closing && !isNaN(Date.parse(closing)) ? new Date(Date.parse(closing) + 10 * 864e5) : new Date(Date.now() + 30 * 864e5);
  // Uploaded documents (any county) are keyed "UP-…" internally: cite the recording number the AI read off the stamp instead.
  const uploaded = file.startsWith('UP-');
  const countyLabel = (res.countyName || '').replace(/, TX$/, '') || 'County';
  const recNo = uploaded ? x?.recording_number : file;
  const recDate = doc?.date || (uploaded && x?.recorded_date) || '';
  const rec = [recDate && `recorded ${recDate}`, recNo ? `${uploaded ? countyLabel : 'Harris County'} Clerk file no. ${recNo}` : x?.instrument_date ? `dated ${x.instrument_date}` : '', opts.original || x?.principal_amount ? `original amount ${money(opts.original || x?.principal_amount)}` : ''].filter(Boolean).join(', ');
  const what = opts.kind === 'loan' ? 'loan secured by a deed of trust' : 'lien';

  const subject = `Payoff request: ${borrowers} – ${address}${accounts[0] ? ' – ' + accounts[0] : ''}`;
  const body = [
    `To ${holder}:`,
    '',
    `${company} is under contract to purchase the property below from your borrower/obligor. Please send a written final payoff statement for the ${what} described below, good through ${usDate(good)}, including the per diem.`,
    '',
    `Borrower / obligor: ${borrowers}`,
    `Property: ${address}`,
    legal ? `Legal description: ${legal}` : '',
    `Recorded instrument: ${rec}`,
    ...accounts.map(a => `Reference: ${a}`),
    '',
    'The borrower\'s signed authorization to release this information to us is attached.',
    '',
    'Please send the payoff statement and wiring instructions to:',
    `${me.name}, ${company}`,
    me.email,
    '',
    'Thank you,',
    me.name,
    company,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');

  const authText = [
    'AUTHORIZATION TO RELEASE PAYOFF INFORMATION',
    '',
    `Lender / lienholder: ${holder}`,
    ...accounts.map(a => `Reference: ${a}`),
    `Recorded instrument: ${rec}`,
    `Property: ${address}`,
    '',
    `I/We, ${borrowers}, authorize ${holder} to release payoff statements, account balances, and any information needed to pay off the above ${what} to ${company} and its representatives, including ${me.name} (${me.email}), and to the title company handling the closing. A copy of this authorization is as valid as the original.`,
    '',
    'Borrower signature: ______________________________   Date: ____________',
    'Printed name: __________________________________',
    'Last 4 of SSN (if required by lender): ________',
    '',
    'Co-borrower signature: ___________________________   Date: ____________',
    'Printed name: __________________________________',
  ].join('\n');

  const missing: string[] = [];
  if (!email) missing.push('email address (recorded documents rarely list one: call the servicer or use the fax or mailing address)');
  if (!accounts.length) missing.push('loan or account number (ask the seller for a recent statement)');
  const min = accounts.map(a => (a.match(/\bMIN\D*(\d{18})/i) || [])[1]).find(Boolean);
  if (min && opts.kind === 'loan') missing.push(`current servicer (the original lender may have sold the loan: look up MIN ${min} at www.mers-servicerid.org or call MERS at 888-679-6377)`);
  if (!x) missing.push('document details (the AI has not read this document)');
  return { file, holder, to: email, fax, mail, phone, accounts, subject, body, authText, missing };
}

/** Gmail compose link with the draft filled in (staff press Send in their own Gmail). */
export const gmailComposeUrl = (d: { to: string; subject: string; body: string }) =>
  'https://mail.google.com/mail/?view=cm&fs=1' + `&to=${encodeURIComponent(d.to)}&su=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.body)}`;

/** Where a deal stands on payoff requests, for the icon next to the address. Null = nothing to request (or not analyzed). */
export type ReqState = { state: 'todo' | 'sent' | 'received'; total: number; sent: number; received: number };
type MiniItem = { file: string; status?: string; description?: string };
export function requestState(payoff: { loans?: MiniItem[]; liens?: MiniItem[] } | null | undefined, logs: Record<string, SentLog[]> | null | undefined): ReqState | null {
  if (!payoff) return null;
  const live = (s?: string) => s === 'open' || s === 'unknown';
  const items = [
    ...(payoff.loans || []).filter(l => live(l.status)),
    ...(payoff.liens || []).filter(l => live(l.status) && !/lis pendens|foreclos/i.test(l.description || '')),
  ];
  if (!items.length) return null;
  const got = (f: string) => (logs?.[f] || []).some(x => x.via === 'received');
  const sent = items.filter(i => (logs?.[i.file] || []).length).length;
  const received = items.filter(i => got(i.file)).length;
  return { state: received === items.length ? 'received' : sent === items.length ? 'sent' : 'todo', total: items.length, sent, received };
}
