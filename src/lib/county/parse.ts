// Pure text helpers for reading county web pages. No Node or browser APIs, so they run anywhere.

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCharCode(n) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

/** Turns a page into trimmed, non-empty text lines (roughly what a person sees, one cell or line per row). */
export function htmlToLines(html: string): string[] {
  const t = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th|tr|div|p|li|h[1-6]|table|section|label|option|dt|dd|legend)>/gi, '\n')
    .replace(/<(td|th|tr|div|p|li|h[1-6]|table|dt|dd)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decode(t).split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export const money = (s: string | undefined | null): number | null => {
  if (!s) return null;
  const m = String(s).match(/-?\$?\s*-?[\d,]+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0].replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** Index of the first line matching `label` at or after `from`. */
export function findLine(lines: string[], label: RegExp, from = 0): number {
  for (let i = from; i < lines.length; i++) if (label.test(lines[i])) return i;
  return -1;
}

/** The value for a label: the text after the label on the same line, or else the next line. */
export function valueAfter(lines: string[], label: RegExp, from = 0): string {
  const i = findLine(lines, label, from);
  if (i < 0) return '';
  const rest = lines[i].replace(label, '').replace(/^[\s:]+/, '').trim();
  if (rest) return rest;
  return lines[i + 1] || '';
}

export const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase());

// ---------- Addresses ----------

const SUFFIX = new Set(['ST', 'STREET', 'DR', 'DRIVE', 'RD', 'ROAD', 'LN', 'LANE', 'AVE', 'AVENUE', 'AV', 'BLVD', 'BOULEVARD', 'CT', 'COURT', 'CIR', 'CIRCLE',
  'WAY', 'PL', 'PLACE', 'TRL', 'TRAIL', 'PKWY', 'PARKWAY', 'HWY', 'HIGHWAY', 'CV', 'COVE', 'LOOP', 'TER', 'TERRACE', 'XING', 'CRK', 'CREEK', 'PATH', 'RUN', 'PASS', 'SQ', 'PT', 'BND', 'BEND']);
const DIRS: Record<string, string> = { N: 'N', NORTH: 'N', S: 'S', SOUTH: 'S', E: 'E', EAST: 'E', W: 'W', WEST: 'W', NE: 'NE', NW: 'NW', SE: 'SE', SW: 'SW' };

export type Addr = { raw: string; number: string; dir: string; street: string; suffix: string; unit: string; city: string; state: string; zip: string };

/** "2211 S Kirkwood Rd, #9, Houston, TX 77077" → parts. Tolerant of missing commas. */
export function parseAddress(raw: string): Addr {
  const s = raw.toUpperCase().replace(/[.]/g, ' ').replace(/\s+-\s+LOT.*$/, '').replace(/\s+/g, ' ').trim();
  const zip = (s.match(/\b(\d{5})(?:-\d{4})?\s*$/) || [])[1] || '';
  const state = (s.match(/\b([A-Z]{2})\s*\d{5}(?:-\d{4})?\s*$/) || [])[1] || '';
  const parts = s.replace(/\b[A-Z]{2}\s*\d{5}(?:-\d{4})?\s*$/, '').replace(/\b\d{5}\s*$/, '').split(',').map(p => p.trim()).filter(Boolean);
  const line1 = parts[0] || '';
  let city = parts.length > 1 ? parts[parts.length - 1] : '';
  const unitPart = parts.slice(1, -1).find(p => /^(#|UNIT|APT|STE)/.test(p)) || '';
  let toks = line1.split(' ');
  const number = /^\d+[A-Z]?$/.test(toks[0] || '') ? toks.shift()! : '';
  let unit = unitPart.replace(/^(#|UNIT|APT|STE)\s*/, '');
  const hashIdx = toks.findIndex(t => t.startsWith('#') || t === 'UNIT' || t === 'APT');
  if (hashIdx >= 0) { unit = unit || toks.slice(hashIdx).join(' ').replace(/^(#|UNIT|APT)\s*/, '').replace(/^#/, ''); toks = toks.slice(0, hashIdx); }
  // No comma before the city ("1902 Edna Smith Dr Garland"): the city is whatever follows the street suffix.
  if (!city) {
    const si = toks.findIndex((t, i) => i > 0 && SUFFIX.has(t));
    if (si >= 0 && si < toks.length - 1) { city = toks.slice(si + 1).join(' '); toks = toks.slice(0, si + 1); }
  } else {
    // "304 W HOWARD ST MALDEN" style inside the first part
    const si = toks.findIndex((t, i) => i > 0 && SUFFIX.has(t));
    if (si >= 0 && si < toks.length - 1 && parts.length === 1) { city = toks.slice(si + 1).join(' '); toks = toks.slice(0, si + 1); }
  }
  let dir = '';
  if (toks.length > 1 && DIRS[toks[0]]) dir = DIRS[toks.shift()!];
  let suffix = '';
  if (toks.length > 1 && SUFFIX.has(toks[toks.length - 1])) suffix = toks.pop()!;
  return { raw, number, dir, street: toks.join(' '), suffix, unit: unit.trim(), city: city.trim(), state, zip };
}

// ---------- Harris County Tax Office statement ----------

export type HarrisTax = {
  account: string; asOf: string; owner: string[]; mailing: string; situs: string; legal: string[];
  lot: string; block: string; subdivision: string; section: string;
  land: number | null; improvement: number | null; market: number | null; appraised: number | null; exemptions: string;
  currentLevy: number | null; currentDue: number | null; priorDue: number | null; priorDetail: string[]; totalDue: number | null; taxYear: string;
  mortgageRequested: boolean;
};

export function parseHarrisStatement(html: string): HarrisTax | null {
  const L = htmlToLines(html);
  const ai = L.findIndex(l => /^\d{3}-\d{3}-\d{3}-\d{4}$/.test(l));
  if (ai < 0) return null;
  const account = L[ai].replace(/-/g, '');
  const asOf = /\w+ \d{1,2}, \d{4}/.test(L[ai + 1] || '') ? L[ai + 1] : '';
  const pd = findLine(L, /^Property Description$/, ai);
  const head = L.slice(ai + (asOf ? 2 : 1), pd < 0 ? ai + 6 : pd);
  const firstAddr = head.findIndex((l, i) => i > 0 && /^(\d|P\s*O\s*BOX|PO BOX|C\/O|%)/i.test(l));
  const owner = firstAddr < 0 ? head.slice(0, 1) : head.slice(0, firstAddr);
  const mailing = (firstAddr < 0 ? head.slice(1) : head.slice(firstAddr)).join(', ');
  const nx = findLine(L, /^Notes\/Exemptions$/, pd);
  const lv = findLine(L, /^Land - Market Value/, pd);
  const desc = L.slice((nx >= 0 ? nx : pd) + 1, lv < 0 ? undefined : lv);
  const situs = desc[0] || '';
  const legal = desc.slice(1);
  const legalText = legal.join(' ');
  const lot = (legalText.match(/\bLTS?\s+([\w&\- ]+?)(?=\s+BLK|\s*$)/) || [])[1] || '';
  const block = (legalText.match(/\bBLK\s+([\w-]+)/) || [])[1] || '';
  const subLine = legal.find(l => !/\bLTS?\b|\bBLK\b|^\.?\d*\.?\d+\s*AC$|^TR\b|^ABST?\b/.test(l)) || '';
  const section = (subLine.match(/\bSEC\s+(\w+)/) || [])[1] || '';
  const subdivision = subLine.replace(/\bSEC\s+\w+.*$/, '').replace(/\b(U\/R|R\/P|AMEND|REPLAT|PH\s*\w+|PAR R\/P)\b.*$/, '').trim();
  const num = (re: RegExp) => money(valueAfter(L, re, pd));
  const ap = findLine(L, /^Appraised Value:/, pd);
  const tj = findLine(L, /^Taxing Jurisdiction$/, ap);
  const exLines = ap >= 0 ? L.slice(ap + 2, tj < 0 ? ap + 4 : tj).filter(l => !/mortgage company/i.test(l)) : [];
  const levyI = findLine(L, /^Total \d{4} Taxes Due/);
  const taxYear = levyI >= 0 ? (L[levyI].match(/\d{4}/) || [''])[0] : '';
  const pi = findLine(L, /^Prior year\(s\) taxes due/i);
  const ti = findLine(L, /^Total Amount Due For/i, Math.max(pi, 0));
  const priorLines = pi >= 0 ? L.slice(pi, ti < 0 ? pi + 3 : ti) : [];
  const priorAmounts = priorLines.map(l => l.replace(/^Prior year\(s\) taxes due \(if any\):?/i, '')).map(l => money(l)).filter((n): n is number => n != null);
  const priorDetail = priorLines.slice(1).filter(l => /\d{4}/.test(l) && /\$/.test(l));
  return {
    account, asOf, owner, mailing, situs, legal, lot: lot.trim(), block, subdivision, section,
    land: num(/^Land - Market Value:?/), improvement: num(/^Impr - Market Value:?/), market: num(/^Total Market Value:?/), appraised: num(/^Appraised Value:/),
    exemptions: exLines.join(', '),
    currentLevy: levyI >= 0 ? money(valueAfter(L, /^Total \d{4} Taxes Due[^:]*:?/)) : null,
    currentDue: money(valueAfter(L, /^Total Current Taxes Due:?/)),
    priorDue: priorAmounts.length ? Math.max(...priorAmounts) : null,
    priorDetail, totalDue: money(valueAfter(L, /^Total Amount Due For[^:]*:?/)), taxYear,
    mortgageRequested: /requested by a mortgage company/i.test(html),
  };
}

// ---------- Harris County Clerk real property results ----------

export type ClerkDoc = { file: string; date: string; type: string; typeLabel: string; kind: DocKind; grantors: string[]; grantees: string[]; legal: string; pages: string; film: string; image?: string };
export type DocKind = 'deed' | 'mortgage' | 'release' | 'lien' | 'foreclosure' | 'lis_pendens' | 'other';

const HARRIS_TYPES: Record<string, [string, DocKind]> = {
  'W/D': ['Warranty deed', 'deed'], 'WD': ['Warranty deed', 'deed'], 'D': ['Deed', 'deed'], 'DEED': ['Deed', 'deed'], 'S/W/D': ['Special warranty deed', 'deed'],
  'Q/C': ['Quitclaim deed', 'deed'], 'QCD': ['Quitclaim deed', 'deed'], 'GIFT/D': ['Gift deed', 'deed'], 'EXEC/D': ['Executor deed', 'deed'],
  'D/T': ['Deed of trust (mortgage)', 'mortgage'], 'DT': ['Deed of trust (mortgage)', 'mortgage'], 'MOD': ['Loan modification', 'mortgage'],
  'ASSGN': ['Assignment', 'other'], 'ASGN': ['Assignment', 'other'], 'REL': ['Release', 'release'], 'RELS': ['Release', 'release'], 'P/REL': ['Partial release', 'release'],
  'ABS/J': ['Abstract of judgment', 'lien'], 'A/J': ['Abstract of judgment', 'lien'], 'ABST/J': ['Abstract of judgment', 'lien'], 'JUDG': ['Judgment', 'lien'],
  'LIEN': ['Lien', 'lien'], 'M/L': ["Mechanic's lien", 'lien'], 'F/T/L': ['Federal tax lien', 'lien'], 'FTL': ['Federal tax lien', 'lien'], 'FED/L': ['Federal tax lien', 'lien'],
  'S/T/L': ['State tax lien', 'lien'], 'STL': ['State tax lien', 'lien'], 'C/S/L': ['Child support lien', 'lien'], 'HOSP/L': ['Hospital lien', 'lien'], 'H/L': ['Hospital lien', 'lien'],
  'L/P': ['Lis pendens', 'lis_pendens'], 'LP': ['Lis pendens', 'lis_pendens'], 'LISP': ['Lis pendens', 'lis_pendens'],
  'APPT': ['Appointment of substitute trustee', 'foreclosure'], 'APPT/S/T': ['Appointment of substitute trustee', 'foreclosure'], 'S/T/D': ["Substitute trustee's deed", 'foreclosure'],
  'TR/D': ["Trustee's deed", 'foreclosure'], 'N/T/S': ['Notice of trustee sale', 'foreclosure'], 'NTS': ['Notice of trustee sale', 'foreclosure'],
  'AFFT': ['Affidavit', 'other'], 'AFF': ['Affidavit', 'other'], 'A/H': ['Affidavit of heirship', 'other'], 'P/A': ['Power of attorney', 'other'], 'MEMO': ['Memorandum', 'other'],
  'EASE': ['Easement', 'other'], 'ESMT': ['Easement', 'other'],
};

export function classifyDocType(code: string): { label: string; kind: DocKind } {
  const c = code.toUpperCase().trim();
  const hit = HARRIS_TYPES[c];
  if (hit) return { label: hit[0], kind: hit[1] };
  if (/TRUSTEE.?S DEED|SUBSTITUTE TRUSTEE|FORECLOS/.test(c)) return { label: titleCase(code), kind: 'foreclosure' };
  if (/LIS PENDENS/.test(c)) return { label: 'Lis pendens', kind: 'lis_pendens' };
  if (/JUDG|LIEN/.test(c) && !/RELEASE/.test(c)) return { label: titleCase(code), kind: 'lien' };
  if (/RELEASE/.test(c)) return { label: titleCase(code), kind: 'release' };
  if (/DEED OF TRUST|MORTGAGE/.test(c)) return { label: titleCase(code), kind: 'mortgage' };
  if (/DEED/.test(c)) return { label: titleCase(code), kind: 'deed' };
  return { label: code, kind: 'other' };
}

const strip = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Results of a Harris County Clerk real property search (RP_R.aspx). Rows are read by their element ids. */
export function parseHarrisClerk(html: string): { docs: ClerkDoc[]; message: string; truncated: boolean } {
  const docs: ClerkDoc[] = [];
  const starts = [...html.matchAll(/ListView1_ctrl(\d+)_lblFileNo"[^>]*>/g)];
  starts.forEach((s, k) => {
    const chunk = html.slice(s.index!, k + 1 < starts.length ? starts[k + 1].index : s.index! + 20000);
    const span = (id: string) => strip((chunk.match(new RegExp(`_${id}"[^>]*>([\\s\\S]*?)<\\/(?:span|a)>`)) || [])[1] || '');
    const file = strip(chunk.slice(chunk.indexOf('>') + 1, chunk.indexOf('<')));
    const type = span('lnkdetailtest');
    const t = classifyDocType(type);
    const doc: ClerkDoc = { file, date: span('lblFileDate'), type, typeLabel: t.label, kind: t.kind, grantors: [], grantees: [], legal: '', pages: span('lblPgs'), film: span('HyperLinkFCEC') };
    for (const m of chunk.matchAll(/_lvOR_ctrl\d+_row"[^>]*>([\s\S]*?)<\/tr>/g)) {
      const txt = strip(m[1]);
      const mm = txt.match(/^(Grantor|Grantee|Trustee)\s*:\s*(.+)$/i);
      if (mm && /grantor/i.test(mm[1])) doc.grantors.push(mm[2]);
      else if (mm && /grantee/i.test(mm[1])) doc.grantees.push(mm[2]);
    }
    const legal: string[] = [];
    const lv = (id: string) => strip((chunk.match(new RegExp(`lvLegal_ctrl0_${id}"[^>]*>([\\s\\S]*?)<\\/span>`)) || [])[1] || '');
    const sub = lv('lblSubDivAdd'); if (sub) legal.push(sub);
    for (const [id, label] of [['lblSection', 'Sec'], ['lblLot', 'Lot'], ['lblBlock', 'Blk'], ['lblUnit', 'Unit'], ['lblAbstract', 'Abst'], ['lblTract', 'Tract'], ['lblReserve', 'Res']]) {
      const v = lv(id); if (v) legal.push(`${label} ${v}`);
    }
    doc.legal = legal.join(' · ');
    const img = (chunk.match(/_HyperLinkFCEC"[^>]*href="([^"]+)"/) || [])[1];
    if (img) doc.image = 'https://www.cclerk.hctx.net/Applications/WebSearch/' + decode(img);
    if (doc.file) docs.push(doc);
  });
  const L = htmlToLines(html);
  const message = L.find(l => /no records|valid date range|too many|exceed|maximum/i.test(l)) || '';
  return { docs, message, truncated: /DataPager|lnkNext|>\s*Next\s*</i.test(html) };
}

// ---------- Dallas CAD account detail ----------

export type DallasCad = {
  account: string; kind: string; situs: string; owner: string[]; mailing: string; legal: string[];
  deedDate: string; deedInstrument: string; deedRecordedDate: string;
  improvement: number | null; land: number | null; market: number | null; valueYear: string;
  yearBuilt: string; livingArea: string; beds: string; baths: string; stories: string; buildingClass: string;
  exemptions: string[]; estTaxes: number | null; homesteadNote: string;
};

export function parseDallasCad(html: string, account: string): DallasCad | null {
  const L = htmlToLines(html);
  const ai = findLine(L, /Account #\s*\d+/);
  if (ai < 0) return null;
  const kind = (L[ai].match(/^(\w+) Account/) || [])[1] || '';
  const exact = (label: string, from = ai) => { const i = L.indexOf(label, from); return i < 0 ? '' : L[i + 1] || ''; };
  const si = findLine(L, /Address:$/, ai);
  const situs = si >= 0 ? L[si + 1] || '' : '';
  const oi = findLine(L, /^Owner \(Current/, ai);
  const oe = [findLine(L, /^Multi-Owner/, oi), findLine(L, /^Legal Desc/, oi), findLine(L, /^HS APPLICATION/i, oi)].filter(x => x > oi).sort((a, b) => a - b)[0] ?? oi + 4;
  const ob = oi < 0 ? [] : [L[oi].replace(/^Owner \(Current \d{4}\)\s*/, ''), ...L.slice(oi + 1, oe)].filter(Boolean);
  const fa = ob.findIndex((l, i) => i > 0 && /^(\d|P\s*O\s*BOX|PO BOX|C\/O|%)/i.test(l));
  const owner = (fa < 0 ? ob.slice(0, 1) : ob.slice(0, fa)).map(o => o.replace(/\s*&$/, ''));
  const mailing = (fa < 0 ? ob.slice(1) : ob.slice(fa)).join(', ');
  const li = findLine(L, /^Legal Desc \(Current/, ai);
  const legal: string[] = [];
  for (let i = li + 1; li >= 0 && i < li + 14; i++) {
    const m = (L[i] || '').match(/^\d:\s*(.*)$/);
    if (!m) break;
    if (m[1]) legal.push(m[1]);
    else if (L[i + 1] && !/^\d:|^Deed Transfer/.test(L[i + 1])) { legal.push(L[i + 1]); i++; }
  }
  const lt = legal.join(' ');
  const inst = (lt.match(/\b(?:INT|INS)?(\d{12})\b/) || lt.match(/\b(VOL\s*\d+\S*\s*(?:PG|\/)\s*\d+)/i) || [])[1] || '';
  const dd = (lt.match(/\bDD(\d{2})(\d{2})(\d{4})\b/) || []);
  const deedRecordedDate = dd.length ? `${dd[1]}/${dd[2]}/${dd[3]}` : '';
  const vi = findLine(L, /^\d{4} (Certified|Preliminary) Values$/, Math.max(li, ai));
  const valueYear = vi >= 0 ? L[vi].slice(0, 4) : '';
  const valLines = vi >= 0 ? L.slice(vi, vi + 10).join(' ') : '';
  const amts = (valLines.match(/\$[\d,]+/g) || []).map(money);
  const bi = Math.max(findLine(L, /^Main Improvement/, ai), ai);
  let baths = exact('# Baths (Full/Half)', bi);
  if (/\/\s*$/.test(baths)) { const j = L.indexOf('# Baths (Full/Half)', bi); baths = `${baths.replace(/\s*\/\s*$/, '')} full, ${L[j + 2] || 0} half`; }
  const ex = findLine(L, /^Exemptions \(/);
  const exEnd = findLine(L, /^Taxable Value/, ex);
  const exemptions = ex >= 0 ? L.slice(ex, exEnd < 0 ? ex + 30 : exEnd).filter(l => /EXEMPT|OVER 65|DISAB|VETERAN|HOMESTEAD/i.test(l) && !/^Exemptions|Exemption Details/i.test(l)) : [];
  return {
    account, kind, situs, owner, mailing,
    // Drop DCAD's internal codes (deed instrument/date line, map/parcel ID line); they show up as "Last deed" instead.
    legal: legal.filter(l => !/^(INT|INS)\d{12}\b|^\d{4}\s+\w{3}\s+\w{3,5}\s+\w{6,}/.test(l)),
    deedDate: valueAfter(L, /^Deed Transfer Date:/), deedInstrument: inst, deedRecordedDate,
    improvement: amts[0] ?? null, land: amts[1] ?? null, market: amts[2] ?? null, valueYear,
    yearBuilt: exact('Year Built', bi), livingArea: exact('Living Area', bi), beds: exact('# Bedrooms', bi), baths,
    stories: exact('# Stories', bi), buildingClass: exact('Building Class', bi),
    exemptions: [...new Set(exemptions)], estTaxes: money(valueAfter(L, /^Total Estimated Taxes:/)),
    homesteadNote: L.find(l => /^HS APPLICATION/i.test(l)) || '',
  };
}

/** Account links on a DCAD search results page. */
export function parseDallasSearch(html: string): { id: string; page: string; text: string }[] {
  const out: { id: string; page: string; text: string }[] = [];
  const re = /<a[^>]+href=["']?(AcctDetail(Res|Com|BPP)?\.aspx\?ID=([\w]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) out.push({ id: m[3], page: m[1].split('?')[0], text: decode(m[4].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() });
  return out;
}

// ---------- Dallas County Tax Office ----------

export type DallasTax = { account: string; levy: number | null; currentDue: number | null; priorDue: number | null; totalDue: number | null; owner: string; taxYear: string };

export function parseDallasTax(html: string): DallasTax | null {
  const L = htmlToLines(html);
  const ai = findLine(L, /^Account Number:/);
  if (ai < 0) return null;
  return {
    account: valueAfter(L, /^Account Number:/).replace(/\s+/g, ''),
    owner: valueAfter(L, /^Address:/),
    levy: money(valueAfter(L, /^Current Tax Levy:/)),
    currentDue: money(valueAfter(L, /^Current Amount Due:/)),
    priorDue: money(valueAfter(L, /^Prior Year Amount Due:/)),
    totalDue: money(valueAfter(L, /^Total Amount Due:/)),
    taxYear: ((L.find(l => /refers to the \d{4} Tax Year/.test(l)) || '').match(/\d{4}/) || [''])[0],
  };
}

// ---------- ASP.NET forms ----------

/** All the fields an ASP.NET page would post back (hidden, text, checked boxes, selected options). */
export function formFields(html: string): Record<string, string> {
  const f: Record<string, string> = {};
  const attr = (tag: string, n: string) => { const m = tag.match(new RegExp(`\\b${n}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : null; };
  for (const tag of html.match(/<input\b[^>]*>/gi) || []) {
    const name = attr(tag, 'name');
    if (!name) continue;
    const type = (attr(tag, 'type') || 'text').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'image' || type === 'reset' || type === 'file') continue;
    if ((type === 'checkbox' || type === 'radio') && !/\bchecked\b/i.test(tag)) continue;
    f[name] = attr(tag, 'value') ?? (type === 'checkbox' ? 'on' : '');
  }
  const selRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  let m;
  while ((m = selRe.exec(html))) {
    const name = attr(`<x ${m[1]}>`, 'name');
    if (!name) continue;
    const opts = m[2].match(/<option\b[^>]*>/gi) || [];
    const sel = opts.find(o => /\bselected\b/i.test(o)) || opts[0];
    f[name] = sel ? attr(sel, 'value') ?? '' : '';
  }
  return f;
}
