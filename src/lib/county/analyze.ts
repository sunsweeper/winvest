// Server-only: the AI side of the county workup. Reads clerk PDFs (extract) and estimates the payoff (assess).
import Anthropic from '@anthropic-ai/sdk';
import { PDFDocument } from 'pdf-lib';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CountyResult } from './fetchers';
import { estimateLoan, parseMoney, totals, type DocExtract, type LienEst, type LoanEst, type LoanStatus, type PayoffEstimate } from './payoff';

const PAGES = 4; // loan amount, date, parties and maturity are on the first pages; skips the riders and notary pages
const MAX_PARALLEL = 10; // documents the AI reads at the same time

type Rec = CountyResult;
type Doc = NonNullable<Rec['clerk']>['docs'][number];
type Extract = DocExtract | { error: string };

const nullable = (t: string) => ({ type: [t, 'null'] });
const EXTRACT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    readable: { type: 'boolean' },
    doc_kind: { type: 'string', enum: ['deed_of_trust', 'release', 'deed', 'lien', 'judgment', 'lis_pendens', 'foreclosure_notice', 'assignment', 'modification', 'affidavit', 'memorandum', 'other'] },
    summary: { type: 'string' },
    instrument_date: nullable('string'),
    grantors_or_borrowers: { type: 'array', items: { type: 'string' } },
    grantees_lenders_or_claimants: { type: 'array', items: { type: 'string' } },
    principal_amount: nullable('number'),
    interest_rate_pct: nullable('number'),
    maturity_date: nullable('string'),
    loan_type: nullable('string'),
    claim_amount: nullable('number'),
    references: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { file_number: nullable('string'), date: nullable('string'), amount: nullable('number'), description: { type: 'string' } },
        required: ['file_number', 'date', 'amount', 'description'],
      },
    },
    property_address: nullable('string'),
    legal_description: nullable('string'),
    contacts: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { role: { type: 'string' }, name: { type: 'string' }, mailing_address: nullable('string'), phone: nullable('string'), email: nullable('string'), fax: nullable('string') },
        required: ['role', 'name', 'mailing_address', 'phone', 'email', 'fax'],
      },
    },
    account_numbers: { type: 'array', items: { type: 'string' } },
    // Plain strings ("" when not shown): structured outputs allow at most 16 nullable fields per schema.
    recording_number: { type: 'string' },
    recorded_date: { type: 'string' },
  },
  required: ['recording_number', 'recorded_date', 'contacts', 'account_numbers', 'readable', 'doc_kind', 'summary', 'instrument_date', 'grantors_or_borrowers', 'grantees_lenders_or_claimants', 'principal_amount', 'interest_rate_pct', 'maturity_date', 'loan_type', 'claim_amount', 'references', 'property_address', 'legal_description'],
};
const EXTRACT_SYSTEM = `You read scanned Texas county clerk documents (real property records) for a real estate investor.
Return only what the pages actually show. Use null when a value is not on these pages; never estimate or guess.
- instrument_date / maturity_date: YYYY-MM-DD.
- principal_amount: the original loan amount on a deed of trust, modification or assignment. Numbers only.
- interest_rate_pct: only if the pages state the rate (e.g. 4.25). Texas deeds of trust usually do not.
- claim_amount: the amount owed on a lien, judgment, HOA lien, tax lien or mechanic's lien, if stated.
- references: every earlier recorded instrument this document releases, assigns, modifies, forecloses on or refers to, with its clerk file number (e.g. RP-2019-123456 or 20190123456), date and amount when shown.
- recording_number / recorded_date: the clerk's file or instrument number and recording date (YYYY-MM-DD) stamped on the document; empty string if not shown.
- summary: one plain-English sentence on what this document does.
- contacts: every party with contact details on the pages: lender, servicer, lienholder, claimant, their attorney or trustee, and the "return to" / "after recording return to" party. role = how the document names them. Copy mailing address, phone, email and fax exactly as printed; null if not shown.
- account_numbers: loan numbers, account numbers, MIN (MERS) numbers, case/cause numbers and HOA account numbers printed on the pages, each prefixed with what it is (e.g. "Loan #12345", "MIN 1000…", "Cause No. 2024-12345").
- readable: false if the scan is unreadable or blank.
You may see only the first ${PAGES} pages of a longer document.`;

const ASSESS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    loans: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { file: { type: 'string' }, status: { type: 'string', enum: ['open', 'no_extra_debt', 'released', 'likely_paid_off', 'not_this_property', 'unknown'] }, reason: { type: 'string' } },
        required: ['file', 'status', 'reason'],
      },
    },
    liens: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: { file: { type: 'string' }, description: { type: 'string' }, amount: nullable('number'), status: { type: 'string', enum: ['open', 'no_extra_debt', 'released', 'likely_paid_off', 'not_this_property', 'unknown'] }, reason: { type: 'string' } },
        required: ['file', 'description', 'amount', 'status', 'reason'],
      },
    },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    summary: { type: 'string' },
    questions: { type: 'array', items: { type: 'string' } },
  },
  required: ['loans', 'liens', 'confidence', 'summary', 'questions'],
};
const ASSESS_SYSTEM = `You help a Texas real estate wholesaler estimate what it will take to pay off everything against a house before closing.
You get: the deal as the team entered it, the county tax data, the county clerk index for the property (matched by legal description, "lot") and for the owner's name ("name match": may be a different person with the same name), and what was read from the documents the team downloaded. In counties without an automatic pull, the team searched the county site and uploaded the documents themselves ("uploaded by staff"): treat those as found for this property, but check the legal description and names they show, and say so if one looks like a different property or person. County tax data may be missing there.

Decide, for each deed of trust in "loans", whether it is still open:
- released: a release (or a later foreclosure/deed in lieu) on file points to it by file number, or clearly by date, amount and lender.
- likely_paid_off: no release on file, but a later sale of the house by these borrowers or a refinance with a new lender most likely paid it off (releases are sometimes never recorded). Say which document.
- not_this_property: it is on a different lot/address than this house.
- no_extra_debt: still unreleased of record, but it secures the same debt as another loan listed (e.g. a deed of trust to secure assumption, a wraparound, or a second copy). It needs a release at closing but adds no money. Say which loan it duplicates.
- open: nothing shows it was paid off.
- unknown: not enough information.
For "liens", list each lien, judgment, HOA lien, tax lien, mechanic's lien, lis pendens or foreclosure notice that could affect this house, with the amount if known (null if not), and the same statuses. Do not list the team's own memorandum of contract, affidavits or other documents that are not debts or suits. Judgments and federal tax liens attach to any Texas property of the debtor, so a name match counts unless the names clearly differ (but say it needs a title company to confirm identity). A lis pendens or foreclosure notice is not a dollar amount by itself: give amount null and explain what it means for the payoff (arrears, late fees, attorney fees on top of the loan balance).

Then write "summary": 3 to 6 plain sentences for the acquisitions team. State which loans and liens drive the payoff, how it compares to the mortgage balance the team entered (if any), and anything alarming. Be blunt and specific. The loan balances are estimates from the original amount and an assumed rate; say so once, briefly.
"questions": up to 5 short things to ask the seller or the title company that would settle the biggest unknowns.
"confidence": high only when every loan's status is backed by a document; low when key documents could not be read or the picture rests on name matches.
Use only the data given. Never invent file numbers, amounts or lenders.
Everyone on the team reads this, so never state or hint at our purchase (contract) price, the asking price, buyer offers, our fee or the spread, even if the notes mention them; compare the payoff only to the mortgage balance the team entered and the county values.`;

export function aiError(e: unknown) {
  if (e instanceof Anthropic.AuthenticationError) return 'The AI key in Vercel was rejected. An admin needs to check ANTHROPIC_API_KEY.';
  if (e instanceof Anthropic.RateLimitError) return 'The AI is busy. Try again in a minute.';
  if (e instanceof Anthropic.APIError) { console.error('[county-ai]', e.status, e.message); return `The AI service returned an error (${e.status}).`; }
  return (e as Error)?.message || 'Could not reach the AI service.';
}

async function firstPages(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    if (src.getPageCount() <= PAGES + 1) return bytes;
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, Array.from({ length: PAGES }, (_, i) => i));
    pages.forEach(p => out.addPage(p));
    return await out.save();
  } catch {
    return bytes; // send it whole if it can't be split
  }
}

async function extractOne(client: Anthropic, pdf: Uint8Array, doc: Doc | undefined, uploadedAs?: string): Promise<DocExtract> {
  const meta = doc ? `Clerk index: file ${doc.file}, recorded ${doc.date}, type ${doc.typeLabel} (${doc.type}), grantor ${doc.grantors.join('; ') || '-'}, grantee ${doc.grantees.join('; ') || '-'}, legal ${doc.legal || '-'}.`
    : uploadedAs ? `Uploaded by staff from the county clerk site. File name: ${uploadedAs}.` : '';
  const r = await client.beta.messages.create({
    model: 'claude-sonnet-5-5',
    max_tokens: 3000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: EXTRACT_SCHEMA } },
    system: EXTRACT_SYSTEM,
    messages: [{
      role: 'user', content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(pdf).toString('base64') } },
        { type: 'text', text: `${meta}\nRead this document.` },
      ],
    }],
  }, { timeout: 90000 });
  const t = r.content.find(b => b.type === 'text');
  if (r.stop_reason === 'refusal' || !t || t.type !== 'text') throw new Error('The AI could not read this document.');
  return JSON.parse(t.text) as DocExtract;
}

const KIND: Record<string, Doc['kind']> = {
  deed_of_trust: 'mortgage', modification: 'mortgage', release: 'release', deed: 'deed', lien: 'lien', judgment: 'lien',
  lis_pendens: 'lis_pendens', foreclosure_notice: 'foreclosure',
};
const LABEL: Record<string, string> = {
  deed_of_trust: 'Deed of trust (mortgage)', modification: 'Loan modification', release: 'Release', deed: 'Deed', lien: 'Lien', judgment: 'Judgment',
  lis_pendens: 'Lis pendens', foreclosure_notice: 'Foreclosure notice', assignment: 'Assignment', affidavit: 'Affidavit', memorandum: 'Memorandum', other: 'Other',
};
/** "2019-03-04" → "03/04/2019" (the clerk index format). */
const mdy = (iso?: string | null) => { const m = (iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[2]}/${m[3]}/${m[1]}` : ''; };

/** Documents staff uploaded (no clerk index entry), described from what the AI read off them. */
function uploadedDocs(r: Rec, x: Record<string, Extract>): Doc[] {
  const known = new Set((r.clerk?.docs || []).map(d => d.file));
  return Object.keys(r.attachments || {}).filter(f => !known.has(f)).map(file => {
    const e = x[file] && !('error' in x[file]) ? x[file] as DocExtract : undefined;
    const k = e?.doc_kind || 'other';
    return {
      file, date: mdy(e?.recorded_date) || mdy(e?.instrument_date), type: 'UPLOAD', typeLabel: LABEL[k] || 'Document', kind: KIND[k] || 'other',
      grantors: e?.grantors_or_borrowers || [], grantees: e?.grantees_lenders_or_claimants || [], legal: e?.legal_description || '',
      pages: '', film: '', via: ['Upload'],
    };
  });
}


// A small limiter so overlapping batches never read more than MAX_PARALLEL documents at once.
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>(r => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

// Each document's reading is saved in its own row (collection "county_extract", id "<deal>|<file>"),
// so batches read in parallel never overwrite each other. Assess folds them into the deal's county record.
export const extractId = (dealId: string, file: string) => `${dealId}|${file}`;

export async function loadExtracts(admin: SupabaseClient, dealId: string, pulled?: Rec): Promise<Record<string, Extract>> {
  const { data } = await admin.from('records').select('id, data').eq('collection', 'county_extract').like('id', `${dealId}|%`);
  const out: Record<string, Extract> = { ...(pulled?.extracted || {}) };
  for (const r of (data || []) as { id: string; data: Extract }[]) out[r.id.slice(dealId.length + 1)] = r.data;
  return out;
}

/** AI-read the given attached PDFs (all of them in parallel, within the limiter). Returns what it read. */
export async function extractDocs(admin: SupabaseClient, dealId: string, pulled: Rec, files: string[]) {
  const client = new Anthropic();
  const docsByFile = new Map((pulled.clerk?.docs || []).map(d => [d.file, d]));
  const got: Record<string, Extract> = {};
  const t0 = Date.now();
  await Promise.all(files.filter(f => pulled.attachments?.[f]).map(file => slot(async () => {
    let x: Extract;
    try {
      const { data: blob, error } = await admin.storage.from('county-docs').download(pulled.attachments![file].path);
      if (error || !blob) throw new Error('Could not open the saved PDF.');
      const pdf = await firstPages(new Uint8Array(await blob.arrayBuffer()));
      x = await extractOne(client, pdf, docsByFile.get(file), pulled.attachments![file].name);
    } catch (e) {
      x = { error: aiError(e) };
    }
    got[file] = x;
    await admin.from('records').upsert({ collection: 'county_extract', id: extractId(dealId, file), data: x, updated_at: new Date().toISOString() });
  })));
  console.log(`[county-analyze] extract ${dealId} ${files.length} in ${Date.now() - t0}ms, errors=${Object.values(got).filter(x => 'error' in x).length}`);
  return got;
}

/** Attached PDFs not read yet (or that failed, when retry is set). */
export async function unreadFiles(admin: SupabaseClient, dealId: string, pulled: Rec, retry = false) {
  const done = await loadExtracts(admin, dealId, pulled);
  return Object.keys(pulled.attachments || {}).filter(f => !done[f] || (retry && 'error' in done[f]));
}

/** Decide which loans/liens look open, estimate balances, save the payoff (and the readings) on the county record. */
export async function assessDeal(admin: SupabaseClient, dealId: string, who: string): Promise<PayoffEstimate> {
  const t0 = Date.now();
  const [{ data: rec }, { data: deal }] = await Promise.all([
    admin.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle(),
    admin.from('deals').select('data').eq('id', dealId).maybeSingle(),
  ]);
  const pulled = rec?.data as Rec | undefined;
  if (!pulled || !deal) throw new Error('Pull county records for this deal first.');
  const client = new Anthropic();
  const x = await loadExtracts(admin, dealId, pulled);
  // Uploaded documents' extract rows outlive a removal; only count files still attached.
  for (const f of Object.keys(x)) if (!pulled.attachments?.[f]) delete x[f];
  const ok = (f: string) => { const e = x[f]; return e && !('error' in e) ? e as DocExtract : undefined; };
  const d = deal.data as Record<string, unknown>;
  const docs: Doc[] = [...(pulled.clerk?.docs || []), ...uploadedDocs(pulled, x)];
  const docsByFile = new Map(docs.map(d => [d.file, d]));
  const isLoan = (doc: Doc) => doc.kind === 'mortgage' || ['deed_of_trust', 'modification'].includes(ok(doc.file)?.doc_kind || '');
  const loans: LoanEst[] = [];
  const noAmount: string[] = [];
  for (const doc of docs.filter(isLoan)) {
    const est = estimateLoan(doc.file, doc.date, (ok(doc.file)?.grantees_lenders_or_claimants || doc.grantees).join('; '), ok(doc.file));
    if (est) loans.push(est); else noAmount.push(doc.file);
  }
  const taxes = pulled.taxes ? { prior: pulled.taxes.priorDue || 0, current: pulled.taxes.currentDue || 0, year: pulled.taxes.year } : null;

  const input = {
    today: new Date().toISOString().slice(0, 10),
    deal: {
      address: d.address, seller: d.seller_name, second_owner: d.owner_name2, occupancy: d.occupancy,
      mortgage_balance_entered_by_team: d.mortgage_balance || null,
      arv: d.arv || null, notes: String(d.notes || '').slice(0, 2000), title_issue_note: d.title_issue_note || null,
    },
    county: {
      county: pulled.countyName, owner_of_record: pulled.owner, legal: pulled.legal, market_value: pulled.values.market, exemptions: pulled.exemptions,
      taxes, mortgage_company_requested_tax_statement: pulled.taxes?.mortgageRequested || false,
      flags: pulled.flags.map(f => f.text),
    },
    clerk_index: docs.map(doc => ({
      file: doc.file, recorded: doc.date, type: doc.typeLabel, from: doc.grantors.join('; '), to: doc.grantees.join('; '), legal: doc.legal,
      match: doc.via.includes('Upload') ? 'uploaded by staff for this property' : doc.via.includes('Legal:') ? 'lot' : 'name', has_pdf: !!pulled.attachments?.[doc.file],
      read: ok(doc.file) ? { ...ok(doc.file) } : x[doc.file] && 'error' in x[doc.file] ? 'could not read' : undefined,
    })),
    loans_with_estimated_balance_today: loans.map(l => ({ file: l.file, recorded: l.date, lender: l.lender, original: l.original, rate_pct: l.rate, rate_source: l.rateSource, term_months: l.termMonths, est_balance_today: l.balance })),
    loans_with_no_amount_available: noAmount,
  };

  let a: { loans: { file: string; status: LoanStatus; reason: string }[]; liens: LienEst[]; confidence: 'low' | 'medium' | 'high'; summary: string; questions: string[] };
  try {
    const r = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: ASSESS_SCHEMA } },
      system: ASSESS_SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify(input) }],
    }, { timeout: 100000 });
    const t = r.content.find(b => b.type === 'text');
    if (!t || t.type !== 'text') throw new Error('The AI returned no answer.');
    a = JSON.parse(t.text);
  } catch (e) {
    throw new Error(aiError(e));
  }

  const st = new Map(a.loans.map(l => [l.file, l]));
  for (const l of loans) { const s = st.get(l.file); l.status = s?.status || 'unknown'; l.reason = s?.reason || ''; }
  const notes: string[] = [];
  for (const f of noAmount) {
    const s = st.get(f);
    if (s && (s.status === 'open' || s.status === 'unknown')) notes.push(`${f} (${docsByFile.get(f)?.typeLabel || 'loan'}, ${docsByFile.get(f)?.date || ''}) looks ${s.status === 'open' ? 'open' : 'unsettled'} but its amount isn't readable, so it is NOT in the totals. ${s.reason}`);
  }
  const liens = a.liens.map(l => ({ ...l, date: docsByFile.get(l.file)?.date || '' }));
  const { low, high } = totals(loans, liens, taxes);
  // Keep unreadable-amount loans the AI thinks may be open, so they still get a payoff request (after totals: $0 here).
  for (const f of noAmount) {
    const s = st.get(f);
    if (!s || !(s.status === 'open' || s.status === 'unknown')) continue;
    const doc = docsByFile.get(f);
    loans.push({
      file: f, date: doc?.date || '', lender: (ok(f)?.grantees_lenders_or_claimants || doc?.grantees || []).join('; '), original: 0,
      rate: 0, rateSource: 'assumed', termMonths: 0, termSource: 'assumed 30 years', monthsPaid: 0, balance: 0, payment: 0,
      status: s.status, reason: s.reason, amountUnknown: true,
    });
  }
  if (liens.some(l => /lis pendens|foreclos/i.test(l.description) && (l.status === 'open' || l.status === 'unknown'))) {
    notes.push('A lis pendens or foreclosure notice is on file: the real payoff will include missed payments, late fees and attorney fees on top of these numbers.');
  }
  const payoff: PayoffEstimate = {
    at: new Date().toISOString(), by: who,
    loans, liens, taxes, low, high,
    dealInput: parseMoney(d.mortgage_balance),
    confidence: a.confidence, summary: a.summary, questions: a.questions.slice(0, 5), notes,
    docsRead: Object.values(x).filter(v => !('error' in v)).length, docsTotal: Object.keys(pulled.attachments || {}).length,
  };
  const { data: latest } = await admin.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const cur = (latest?.data || pulled) as Rec;
  await admin.from('records').upsert({ collection: 'county_records', id: dealId, data: { ...cur, extracted: x, payoff }, updated_at: new Date().toISOString() });
  console.log(`[county-analyze] assess ${dealId} loans=${loans.length} liens=${liens.length} low=${low} high=${high} ${Date.now() - t0}ms`);
  return payoff;
}
