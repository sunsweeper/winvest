// Server-only: pulls public county records for one property, straight from the county websites.
// Harris: tax office (owner, legal, values, taxes owed) + County Clerk (deeds, deeds of trust, liens, lis pendens).
// Dallas: appraisal district (owner, legal, values, last deed, building) + tax office (taxes owed).
// Dallas County Clerk is behind an anti-bot layer, so it is a link only.
import {
  parseAddress, parseHarrisStatement, parseHarrisClerk, parseDallasCad, parseDallasSearch, parseDallasTax, formFields,
  type Addr, type ClerkDoc, type HarrisTax, type DallasCad, type DallasTax,
} from './parse';

export type County = 'harris' | 'dallas';
export const COUNTY_NAMES: Record<County, string> = { harris: 'Harris County', dallas: 'Dallas County' };

export type Flag = { level: 'red' | 'amber' | 'info'; text: string };
export type Link = { label: string; url: string };
export type SourceStatus = { name: string; ok: boolean; note?: string };

export type CountyResult = {
  version: 1;
  county: County | null;
  countyName: string;
  countySource: string;
  address: string;
  fetched_at: string;
  fetched_by: string;
  account: string;
  owner: string[];
  mailing: string;
  situs: string;
  legal: string[];
  values: { land: number | null; improvement: number | null; market: number | null; appraised: number | null; year: string };
  exemptions: string;
  building?: { yearBuilt: string; livingArea: string; beds: string; baths: string; stories: string };
  lastDeed?: { date: string; instrument: string; recorded: string };
  taxes: { year: string; levy: number | null; currentDue: number | null; priorDue: number | null; totalDue: number | null; detail: string[]; mortgageRequested?: boolean } | null;
  clerk: { docs: (ClerkDoc & { via: string[] })[]; searched: string[]; note: string } | null;
  flags: Flag[];
  links: Link[];
  sources: SourceStatus[];
  error?: string;
  /** True when this county has no automatic pull: staff search the county site and upload the PDFs. */
  manual?: boolean;
  /** Clerk PDFs saved on the deal, by file number (Harris) or by upload id ("UP-…", with the original file name). */
  attachments?: Record<string, { path: string; size: number; pages?: string; at: string; by: string; name?: string }>;
  attachErrors?: Record<string, string>;
  /** What the AI read off each attached PDF, by file number. */
  extracted?: Record<string, DocExtract | { error: string }>;
  /** Latest payoff estimate (see payoff.ts). */
  payoff?: PayoffEstimate;
  /** Payoff requests staff marked as sent, by clerk file number. */
  payoffRequests?: Record<string, { at: string; by: string; to: string; via: string; file: string }[]>;
};

import type { DocExtract, PayoffEstimate } from './payoff';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** A fetch that keeps cookies between requests and follows redirects itself (ASP.NET sites need the session cookie). */
export class Session {
  private jar = new Map<string, string>();
  constructor(private timeoutMs = 20000) {}
  async req(url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; url: string; text: string }> {
    const r = await this.raw(url, init);
    return { status: r.status, url: r.url, text: new TextDecoder().decode(r.bytes) };
  }
  /** Same as req, but returns the body as bytes plus its content type (for PDFs). */
  async raw(url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; url: string; bytes: Uint8Array; type: string }> {
    let u = url, method = init.method || 'GET', body = init.body;
    for (let hop = 0; hop < 6; hop++) {
      const headers: Record<string, string> = { 'User-Agent': UA, Accept: 'text/html,application/json;q=0.9,*/*;q=0.8', ...(init.headers || {}) };
      if (method === 'GET') delete headers['Content-Type'];
      if (this.jar.size) headers.Cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
      const r = await fetch(u, { method, body: method === 'GET' ? undefined : body, headers, redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs), cache: 'no-store' });
      for (const c of r.headers.getSetCookie?.() || []) {
        const [kv] = c.split(';');
        const i = kv.indexOf('=');
        if (i > 0) this.jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
      }
      const loc = r.headers.get('location');
      if (r.status >= 300 && r.status < 400 && loc) {
        u = new URL(loc, u).toString();
        method = 'GET'; body = undefined;
        continue;
      }
      return { status: r.status, url: u, bytes: new Uint8Array(await r.arrayBuffer()), type: r.headers.get('content-type') || '' };
    }
    throw new Error('Too many redirects');
  }
}

export const enc = (o: Record<string, string>) => new URLSearchParams(o).toString();
export const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
export const looksBlocked = (t: string) => /cf-chl|challenge-platform|Just a moment|Attention Required|captcha/i.test(t);

// ---------- County detection ----------

const HARRIS_CITIES = ['HOUSTON', 'KATY', 'SPRING', 'HUMBLE', 'BAYTOWN', 'PASADENA', 'TOMBALL', 'CYPRESS', 'HUFFMAN', 'CROSBY', 'BELLAIRE', 'LA PORTE', 'DEER PARK', 'SOUTH HOUSTON', 'GALENA PARK', 'JACINTO CITY', 'SEABROOK', 'WEBSTER', 'KINGWOOD', 'HOCKLEY', 'WALLER', 'CHANNELVIEW', 'HIGHLANDS', 'JERSEY VILLAGE', 'NASSAU BAY', 'ATASCOCITA'];
const DALLAS_CITIES = ['DALLAS', 'GARLAND', 'IRVING', 'MESQUITE', 'RICHARDSON', 'CARROLLTON', 'ROWLETT', 'DESOTO', 'DUNCANVILLE', 'LANCASTER', 'CEDAR HILL', 'BALCH SPRINGS', 'SEAGOVILLE', 'SACHSE', 'UNIVERSITY PARK', 'HIGHLAND PARK', 'ADDISON', 'FARMERS BRANCH', 'HUTCHINS', 'WILMER', 'SUNNYVALE', 'COPPELL', 'GLENN HEIGHTS', 'GRAND PRAIRIE', 'COCKRELL HILL'];

export async function detectCounty(address: string, a: Addr): Promise<{ county: County | null; name: string; source: string }> {
  try {
    const u = 'https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?' + new URLSearchParams({ address, benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: 'Counties', format: 'json' });
    const r = await fetch(u, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': UA } });
    const j = await r.json();
    const m = j?.result?.addressMatches?.[0];
    const c = m?.geographies?.Counties?.[0];
    if (c?.NAME) {
      const name = String(c.NAME);
      const st = String(c.STATE || '');
      const county = st === '48' && /^Harris/i.test(name) ? 'harris' : st === '48' && /^Dallas/i.test(name) ? 'dallas' : null;
      return { county, name: `${name}${st === '48' ? ', TX' : ''}`, source: 'US Census address lookup' };
    }
  } catch { /* fall through to the city guess */ }
  if (a.state && a.state !== 'TX') return { county: null, name: `Outside Texas (${a.state})`, source: 'address' };
  if (HARRIS_CITIES.includes(a.city)) return { county: 'harris', name: 'Harris County, TX', source: `guessed from the city (${a.city})` };
  if (DALLAS_CITIES.includes(a.city)) return { county: 'dallas', name: 'Dallas County, TX', source: `guessed from the city (${a.city})` };
  return { county: null, name: 'Unknown', source: 'not found' };
}

// ---------- Names ----------

/** "MCCLELLAND TONY W" → "MCCLELLAND TONY"; "SMITH JOHN & MARY" → "SMITH JOHN"; "ACME HOLDINGS LLC" → "ACME HOLDINGS". */
export function searchName(owner: string): string {
  let n = owner.toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  n = n.split(/\s+&\s+|\s+AND\s+/)[0];
  n = n.replace(/\b(ETAL|ET AL|ETUX|ET UX|EST|ESTATE OF|TRUSTEE|TR|TRS|JR|SR|III|II|LIFE ESTATE)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const isCompany = /\b(LLC|INC|CORP|LP|LTD|TRUST|CO|COMPANY|HOLDINGS|PROPERTIES|GROUP|BANK|PARTNERS|INVESTMENTS|HOMES|REALTY|ASSOCIATION|ASSN)\b/.test(n);
  if (isCompany) return n.replace(/\b(LLC|INC|CORP|LP|LTD|CO)\b\s*$/, '').trim();
  const parts = n.split(' ');
  return parts.length >= 3 && parts[parts.length - 1].length === 1 ? parts.slice(0, -1).join(' ') : parts.slice(0, 2).join(' ');
}

const surnames = (s: string) => s.toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !['LLC', 'INC', 'THE', 'AND', 'EST', 'ETAL', 'TRUST', 'TRUSTEE'].includes(w));

// ---------- Harris ----------

const HCTAX = 'https://www.hctax.net';
export const HCLERK = 'https://www.cclerk.hctx.net/Applications/WebSearch/';

async function harrisTax(a: Addr): Promise<{ tax: HarrisTax | null; candidates: { Account: string; Name: string; Address: string }[]; note: string }> {
  const s = new Session();
  const q = `${a.number} ${a.dir ? a.dir + ' ' : ''}${a.street}`.trim();
  const r = await s.req(`${HCTAX}/Property/Actions/AccountsList?jtStartIndex=0&jtPageSize=50&jtSorting=Name%20ASC`, {
    method: 'POST', headers: { ...FORM, 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' }, body: enc({ colSearch: 'address', searchText: q }),
  });
  if (looksBlocked(r.text)) return { tax: null, candidates: [], note: 'The tax office site blocked the request.' };
  let j: { Result?: string; Records?: { Account: string; Name: string; Address: string }[] };
  try { j = JSON.parse(r.text); } catch { return { tax: null, candidates: [], note: `The tax office search answered with something unexpected (HTTP ${r.status}).` }; }
  const recs = (j.Records || []).filter(x => x.Account);
  // Prefer an exact house number + zip match, real property (business personal property accounts start with 2), and the unit if there is one.
  const score = (x: { Account: string; Address: string }) => {
    const ad = (x.Address || '').toUpperCase();
    let sc = 0;
    if (ad.startsWith(a.number + ' ')) sc += 4;
    if (a.zip && ad.includes(a.zip)) sc += 3;
    if (!/^2/.test(x.Account)) sc += 2;
    if (a.unit && new RegExp(`\\b${a.unit}\\b`).test(ad)) sc += 2;
    return sc;
  };
  const sorted = [...recs].sort((x, y) => score(y) - score(x));
  const best = sorted[0];
  if (!best) return { tax: null, candidates: [], note: `No tax account found for "${q}".` };
  const e = await s.req(`${HCTAX}/Property/AccountEncrypt?account=${encodeURIComponent(best.Account)}`, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
  const token = e.text.trim().replace(/^"|"$/g, '');
  const st = await s.req(`${HCTAX}/Property/TaxStatement?account=${encodeURIComponent(token)}`);
  const tax = parseHarrisStatement(st.text);
  return { tax, candidates: sorted.slice(0, 5), note: tax ? '' : 'Found the account but could not read its tax statement.' };
}

const mdY = (d: Date) => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;

async function harrisClerk(tax: HarrisTax | null): Promise<{ docs: (ClerkDoc & { via: string[] })[]; searched: string[]; note: string; ok: boolean }> {
  const P = 'ctl00$ContentPlaceHolder1$';
  type Q = { label: string; fields: Record<string, string> };
  const qs: Q[] = [];
  if (tax?.subdivision && (tax.lot || tax.block)) {
    const f: Record<string, string> = { [P + 'txtDesc']: tax.subdivision };
    if (tax.lot) f[P + 'txtLot'] = tax.lot.split(/[\s&-]/)[0];
    if (tax.block) f[P + 'txtBlock'] = tax.block;
    if (tax.section) f[P + 'txtSection'] = tax.section;
    qs.push({ label: `Legal: ${tax.subdivision}${tax.section ? ' Sec ' + tax.section : ''}${tax.lot ? ' Lot ' + tax.lot : ''}${tax.block ? ' Blk ' + tax.block : ''}`, fields: f });
  }
  const name = tax?.owner?.[0] ? searchName(tax.owner[0]) : '';
  if (name) {
    // The clerk only allows a 2-year window per name search: cover the last 10 years.
    const now = new Date();
    for (let k = 0; k < 5; k++) {
      const to = new Date(now); to.setFullYear(now.getFullYear() - 2 * k);
      const from = new Date(to); from.setFullYear(to.getFullYear() - 2); from.setDate(from.getDate() + 1);
      for (const role of ['txtOR', 'txtEE'] as const) {
        qs.push({ label: `${role === 'txtOR' ? 'Grantor' : 'Grantee'} ${name} ${from.getFullYear()}–${to.getFullYear()}`, fields: { [P + role]: name, [P + 'txtFrom']: mdY(from), [P + 'txtTo']: mdY(to) } });
      }
    }
  }
  if (!qs.length) return { docs: [], searched: [], note: 'Nothing to search with (no legal description or owner found).', ok: false };

  const all = new Map<string, ClerkDoc & { via: string[] }>();
  const notes: string[] = [];
  let failures = 0;
  const worker = async (batch: Q[]) => {
    const s = new Session();
    let form: Record<string, string> | null = null;
    for (const q of batch) {
      try {
        if (!form) {
          const g = await s.req(HCLERK + 'RP.aspx');
          if (looksBlocked(g.text)) { failures++; notes.push('The clerk site blocked the request.'); return; }
          form = formFields(g.text);
        }
        const body = { ...form };
        for (const k of Object.keys(body)) if (/\$txt/.test(k)) body[k] = '';
        Object.assign(body, q.fields, { [P + 'btnSearch']: 'Search' });
        const r = await s.req(HCLERK + 'RP.aspx', { method: 'POST', headers: FORM, body: enc(body) });
        const res = parseHarrisClerk(r.text);
        if (res.message && !res.docs.length && !/no records/i.test(res.message)) notes.push(`${q.label}: ${res.message}`);
        if (res.truncated) notes.push(`${q.label}: more results than one page; showing the first page.`);
        for (const d of res.docs) {
          const prev = all.get(d.file);
          if (prev) { if (!prev.via.includes(q.label.split(' ')[0])) prev.via.push(q.label.split(' ')[0]); }
          else all.set(d.file, { ...d, via: [q.label.split(' ')[0]] });
        }
      } catch (e) {
        failures++;
        notes.push(`${q.label}: ${(e as Error).name === 'TimeoutError' ? 'timed out' : 'failed'}`);
      }
    }
  };
  const lanes = 4;
  await Promise.all(Array.from({ length: lanes }, (_, i) => worker(qs.filter((_, k) => k % lanes === i))));
  const ymd = (d: string) => { const [m, dd, y] = d.split('/'); return `${y}${m}${dd}`; };
  const docs = [...all.values()].sort((x, y) => ymd(y.date).localeCompare(ymd(x.date))).slice(0, 80);
  return { docs, searched: qs.map(q => q.label), note: [...new Set(notes)].slice(0, 6).join(' '), ok: failures < qs.length };
}

async function pullHarris(a: Addr, out: CountyResult) {
  const [tx] = await Promise.allSettled([harrisTax(a)]);
  const t = tx.status === 'fulfilled' ? tx.value : null;
  out.sources.push({ name: 'Harris County Tax Office', ok: !!t?.tax, note: tx.status === 'rejected' ? String((tx.reason as Error)?.message || tx.reason) : t?.note || undefined });
  const tax = t?.tax || null;
  if (tax) {
    out.account = tax.account;
    out.owner = tax.owner;
    out.mailing = tax.mailing;
    out.situs = tax.situs;
    out.legal = tax.legal;
    out.values = { land: tax.land, improvement: tax.improvement, market: tax.market, appraised: tax.appraised, year: tax.taxYear };
    out.exemptions = tax.exemptions;
    out.taxes = { year: tax.taxYear, levy: tax.currentLevy, currentDue: tax.currentDue, priorDue: tax.priorDue, totalDue: tax.totalDue, detail: tax.priorDetail, mortgageRequested: tax.mortgageRequested };
  }
  try {
    const c = await harrisClerk(tax);
    out.clerk = { docs: c.docs, searched: c.searched, note: c.note };
    out.sources.push({ name: 'Harris County Clerk (real property)', ok: c.ok, note: c.note || undefined });
  } catch (e) {
    out.sources.push({ name: 'Harris County Clerk (real property)', ok: false, note: String((e as Error).message) });
  }
  const acct = out.account;
  out.links.push(
    { label: 'Harris tax statement search', url: `${HCTAX}/Property/ViewStatementReceipts` },
    { label: 'HCAD property search' + (acct ? ` (account ${acct})` : ''), url: 'https://search.hcad.org/' },
    { label: 'Harris County Clerk real property search', url: HCLERK + 'RP.aspx' },
    { label: 'Harris District Clerk (lawsuits)', url: 'https://www.hcdistrictclerk.com/eDocs/Public/Search.aspx' },
  );
}

// ---------- Dallas ----------

const DCAD = 'https://www.dallascad.org/';
const DACT = 'https://www.dallasact.com/act_webdev/dallas/';

async function dallasCad(a: Addr): Promise<{ cad: DallasCad | null; note: string }> {
  const s = new Session();
  const g = await s.req(DCAD + 'SearchAddr.aspx');
  if (looksBlocked(g.text)) return { cad: null, note: 'The appraisal district site blocked the request.' };
  const f = formFields(g.text);
  f.txtAddrNum = a.number;
  f.txtStName = a.street;
  if (a.unit) f.txtUnitID = a.unit;
  f.cmdSubmit = 'Search';
  const r = await s.req(DCAD + 'SearchAddr.aspx', { method: 'POST', headers: FORM, body: enc(f) });
  const hits = parseDallasSearch(r.text).filter(h => h.page !== 'AcctDetailBPP.aspx');
  const best = hits.find(h => h.text.toUpperCase().startsWith(`${a.number} `) && (!a.dir || h.text.toUpperCase().includes(` ${a.dir} `))) || hits[0];
  if (!best) return { cad: null, note: `No appraisal account found for "${a.number} ${a.street}".` };
  const d = await s.req(`${DCAD}${best.page}?ID=${encodeURIComponent(best.id)}`);
  const cad = parseDallasCad(d.text, best.id);
  return { cad, note: cad ? (hits.length > 1 ? `${hits.length} accounts matched the address; showing ${best.text}.` : '') : 'Found the account but could not read it.' };
}

async function dallasTax(account: string): Promise<DallasTax | null> {
  const s = new Session();
  const r = await s.req(`${DACT}showdetail2.jsp?can=${encodeURIComponent(account)}&ownerno=0`);
  return parseDallasTax(r.text);
}

async function pullDallas(a: Addr, out: CountyResult) {
  let cad: DallasCad | null = null;
  try {
    const c = await dallasCad(a);
    cad = c.cad;
    out.sources.push({ name: 'Dallas Central Appraisal District', ok: !!cad, note: c.note || undefined });
  } catch (e) {
    out.sources.push({ name: 'Dallas Central Appraisal District', ok: false, note: String((e as Error).message) });
  }
  if (cad) {
    out.account = cad.account;
    out.owner = cad.owner;
    out.mailing = cad.mailing;
    out.situs = cad.situs;
    out.legal = cad.legal;
    out.values = { land: cad.land, improvement: cad.improvement, market: cad.market, appraised: null, year: cad.valueYear };
    out.exemptions = cad.exemptions.join(', ');
    out.building = { yearBuilt: cad.yearBuilt, livingArea: cad.livingArea, beds: cad.beds, baths: cad.baths, stories: cad.stories };
    out.lastDeed = { date: cad.deedDate, instrument: cad.deedInstrument, recorded: cad.deedRecordedDate };
    try {
      const t = await dallasTax(cad.account);
      out.sources.push({ name: 'Dallas County Tax Office', ok: !!t, note: t ? undefined : 'Could not read the tax account.' });
      if (t) out.taxes = { year: t.taxYear, levy: t.levy, currentDue: t.currentDue, priorDue: t.priorDue, totalDue: t.totalDue, detail: [] };
    } catch (e) {
      out.sources.push({ name: 'Dallas County Tax Office', ok: false, note: String((e as Error).message) });
    }
  }
  out.sources.push({ name: 'Dallas County Clerk', ok: false, note: 'Link only: the clerk site blocks automated searches.' });
  const ps = (v: string) => `https://dallas.tx.publicsearch.us/results?department=RP&searchType=quickSearch&searchValue=${encodeURIComponent(v)}`;
  if (cad?.owner[0]) out.links.push({ label: `Dallas Clerk: records for ${searchName(cad.owner[0])}`, url: ps(searchName(cad.owner[0])) });
  if (cad?.deedInstrument && /^\d{12}$/.test(cad.deedInstrument)) out.links.push({ label: `Dallas Clerk: last deed #${cad.deedInstrument}`, url: ps(cad.deedInstrument) });
  if (cad?.legal[0]) out.links.push({ label: `Dallas Clerk: subdivision ${cad.legal[0]}`, url: ps(cad.legal[0].replace(/\bPH\b.*$/, '').trim()) });
  if (cad) out.links.push({ label: 'DCAD account page', url: `${DCAD}AcctDetailRes.aspx?ID=${cad.account}` }, { label: 'Dallas County tax account', url: `${DACT}showdetail2.jsp?can=${cad.account}&ownerno=0` });
  out.links.push({ label: 'Dallas County District Clerk (lawsuits)', url: 'https://courtsportal.dallascounty.org/DALLASPROD' });
}

// ---------- Other Texas counties (staff download, the app reads) ----------

// Counties whose clerk search runs on PublicSearch (Kofile/GovOS). It has a free name search, but blocks automated
// requests, so the app links to a search prefilled with the owner's name and staff upload the PDFs they download.
const PUBLICSEARCH: Record<string, string> = {
  dallas: 'dallas', tarrant: 'tarrant', bexar: 'bexar', montgomery: 'montgomery', collin: 'collin', nueces: 'nueces',
};
const OTHER_CLERK: Record<string, Link> = {
  'fort bend': { label: 'Fort Bend County Clerk records search', url: 'http://ccweb.co.fort-bend.tx.us/' },
  galveston: { label: 'Galveston County Clerk records search', url: 'https://ava.fidlar.com/TXGalveston' },
  brazoria: { label: 'Brazoria County Clerk records search (login required)', url: 'https://brazoriacountyclerktx.gov/search-records' },
  travis: { label: 'Travis County Clerk records search', url: 'https://www.tccsearch.org/' },
};
/** "Fort Bend County, TX" → "fort bend". */
export const countyKey = (name: string) => name.replace(/,.*$/, '').replace(/\s+county$/i, '').trim().toLowerCase();
export const publicSearchUrl = (key: string, q: string) =>
  `https://${PUBLICSEARCH[key]}.tx.publicsearch.us/results?department=RP&searchType=quickSearch&searchValue=${encodeURIComponent(q)}`;

function manualLinks(out: CountyResult, sellerName: string) {
  const key = countyKey(out.countyName);
  const who = sellerName.trim() ? searchName(sellerName) : '';
  if (PUBLICSEARCH[key]) {
    if (who) out.links.push({ label: `${titleCase(key)} County Clerk: records for ${who} (free search)`, url: publicSearchUrl(key, who) });
    out.links.push({ label: `${titleCase(key)} County Clerk records search`, url: `https://${PUBLICSEARCH[key]}.tx.publicsearch.us/` });
  } else if (OTHER_CLERK[key]) {
    out.links.push(OTHER_CLERK[key]);
  }
  if (key && !/unknown|outside/.test(key)) {
    out.links.push({ label: `TexasFile: ${titleCase(key)} County records ($1 a page, every Texas county)`, url: `https://www.texasfile.com/search/texas/${key.replace(/\s+/g, '-')}-county/county-clerk-records/` });
  } else {
    out.links.push({ label: 'TexasFile: county records ($1 a page, every Texas county)', url: 'https://www.texasfile.com/search/texas/' });
  }
}
const titleCase = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase());

// ---------- Flags ----------

function addFlags(out: CountyResult, sellerName: string) {
  const f = out.flags;
  const fmt = (n: number) => '$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (out.taxes?.priorDue && out.taxes.priorDue > 0) f.push({ level: 'red', text: `Delinquent taxes: ${fmt(out.taxes.priorDue)} owed from prior years.` });
  if (out.owner.length && sellerName.trim()) {
    const own = new Set(out.owner.flatMap(surnames));
    const sel = surnames(sellerName);
    if (sel.length && !sel.some(w => own.has(w))) f.push({ level: 'amber', text: `Seller on the deal (${sellerName}) doesn't match the owner of record (${out.owner.join(' / ')}).` });
  }
  if (out.mailing && out.situs) {
    const num = (out.situs.match(/^\d+/) || [''])[0];
    if (num && !out.mailing.startsWith(num + ' ')) f.push({ level: 'info', text: 'Tax mail goes to a different address than the property (absentee owner or a mailing service).' });
  }
  if (/homestead/i.test(out.exemptions)) f.push({ level: 'info', text: 'Homestead exemption on file (owner-occupied per the county).' });
  if (/over 65|OV65|disab/i.test(out.exemptions)) f.push({ level: 'info', text: 'Over-65 or disability exemption on file.' });
  if (out.taxes?.mortgageRequested) f.push({ level: 'info', text: 'A mortgage company requested the tax statement (likely an escrowed loan).' });
  if (out.clerk?.docs.length) {
    const d = out.clerk.docs;
    const lastDeed = d.find(x => x.kind === 'deed' && x.via.includes('Legal:'));
    const since = (x: { date: string }) => { if (!lastDeed) return true; const k = (s: string) => { const [m, dd, y] = s.split('/'); return `${y}${m}${dd}`; }; return k(x.date) >= k(lastDeed.date); };
    const byLegal = d.filter(x => x.via.includes('Legal:') && since(x));
    const lp = d.filter(x => x.kind === 'lis_pendens' && since(x));
    const fc = d.filter(x => x.kind === 'foreclosure' && since(x));
    const liens = d.filter(x => x.kind === 'lien' && since(x));
    if (fc.length) f.push({ level: 'red', text: `${fc.length} foreclosure-type record${fc.length > 1 ? 's' : ''} (trustee sale / substitute trustee) since the last deed.` });
    if (lp.length) f.push({ level: 'red', text: `${lp.length} lis pendens on record since the last deed.` });
    if (liens.length) f.push({ level: 'amber', text: `${liens.length} lien or judgment record${liens.length > 1 ? 's' : ''} found${liens.some(x => !x.via.includes('Legal:')) ? ' (some by owner name only: check it is the same person)' : ''}.` });
    const dts = byLegal.filter(x => x.kind === 'mortgage').length, rels = byLegal.filter(x => x.kind === 'release').length;
    if (lastDeed) f.push({ level: 'info', text: `Last deed on this lot: ${lastDeed.typeLabel.toLowerCase()} recorded ${lastDeed.date} (${lastDeed.grantees.join(', ') || 'grantee not shown'}). Since then: ${dts} deed${dts === 1 ? '' : 's'} of trust, ${rels} release${rels === 1 ? '' : 's'}.` });
  }
}

// ---------- Entry point ----------

export async function pullCountyRecords(input: { address: string; sellerName?: string; county?: County | null; by: string }): Promise<CountyResult> {
  const a = parseAddress(input.address);
  const out: CountyResult = {
    version: 1, county: null, countyName: '', countySource: '', address: input.address, fetched_at: new Date().toISOString(), fetched_by: input.by,
    account: '', owner: [], mailing: '', situs: '', legal: [], values: { land: null, improvement: null, market: null, appraised: null, year: '' }, exemptions: '',
    taxes: null, clerk: null, flags: [], links: [], sources: [],
  };
  if (!a.number || !a.street) { out.error = 'Could not read a house number and street from the address.'; return out; }
  if (input.county) {
    out.county = input.county; out.countyName = COUNTY_NAMES[input.county] + ', TX'; out.countySource = 'chosen on the deal';
  } else {
    const c = await detectCounty(input.address, a);
    out.county = c.county; out.countyName = c.name; out.countySource = c.source;
  }
  if (!out.county) {
    if (/Outside Texas/.test(out.countyName)) { out.error = `County records cover Texas only. This address looks like ${out.countyName}.`; return out; }
    out.manual = true;
    manualLinks(out, input.sellerName || '');
    out.sources.push({ name: out.countyName && out.countyName !== 'Unknown' ? `${out.countyName.replace(/, TX$/, '')} records` : 'County records', ok: false, note: 'No automatic pull for this county yet: download the documents from the links and upload them here.' });
    return out;
  }
  if (out.county === 'harris') await pullHarris(a, out);
  else await pullDallas(a, out);
  addFlags(out, input.sellerName || '');
  if (!out.account && !out.error) out.error = 'No county account was found for this address. Check the address, or use the links below.';
  return out;
}
