// Server-only: signs in to the Harris County Clerk document portal with the team's free account
// (HC_CLERK_USER / HC_CLERK_PASS in Vercel) and downloads document PDFs (watermarked "unofficial", free).
import { Session, HCLERK, FORM, enc, looksBlocked } from './fetchers';
import { formFields, parseHarrisClerk, decode, type ClerkDoc } from './parse';

export const clerkLoginConfigured = () => !!(process.env.HC_CLERK_USER && process.env.HC_CLERK_PASS);

export type ClerkPdf = { file: string; bytes: Uint8Array; pages?: string } | { file: string; error: string };

const isPdf = (b: Uint8Array) => b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
const td = (b: Uint8Array) => new TextDecoder().decode(b);

export async function clerkLogin(): Promise<Session> {
  const s = new Session(30000);
  const g = await s.req(HCLERK + 'Registration/Login.aspx');
  if (looksBlocked(g.text)) throw new Error('The clerk site blocked the sign-in page.');
  const f = formFields(g.text);
  const userKey = Object.keys(f).find(k => /UserName$/i.test(k));
  const passKey = Object.keys(f).find(k => /Password$/i.test(k)) || (userKey ? userKey.replace(/UserName$/i, 'Password') : '');
  if (!userKey) throw new Error('Could not find the clerk sign-in form.');
  f[userKey] = process.env.HC_CLERK_USER || '';
  f[passKey] = process.env.HC_CLERK_PASS || '';
  const btn = (g.text.match(/name="([^"]*LoginButton)"/i) || [])[1];
  if (btn) f[btn] = 'Log In';
  const r = await s.req(HCLERK + 'Registration/Login.aspx', { method: 'POST', headers: FORM, body: enc(f) });
  if (/Registration\/Login\.aspx/i.test(r.url) && /name="[^"]*Password"/i.test(r.text)) {
    const why = (r.text.match(/(Your login attempt was not successful[^<]*|account[^<]{0,60}(locked|not (been )?activated)[^<]*)/i) || [])[1];
    throw new Error(why ? decode(why).trim() : 'The clerk login was refused. Check HC_CLERK_USER and HC_CLERK_PASS in Vercel.');
  }
  return s;
}

/** Look a document up by file number in this (signed-in) session, so the image link is valid for it. */
async function findDoc(s: Session, file: string): Promise<ClerkDoc | null> {
  const P = 'ctl00$ContentPlaceHolder1$';
  const g = await s.req(HCLERK + 'RP.aspx');
  const f = formFields(g.text);
  for (const k of Object.keys(f)) if (/\$txt/.test(k)) f[k] = '';
  f[P + 'txtFileNo'] = file;
  f[P + 'btnSearch'] = 'Search';
  const r = await s.req(HCLERK + 'RP.aspx', { method: 'POST', headers: FORM, body: enc(f) });
  return parseHarrisClerk(r.text).docs.find(d => d.file === file) || null;
}

/** Follow the clerk's document viewer until we reach the PDF itself. */
async function fetchPdf(s: Session, url: string): Promise<Uint8Array> {
  let u = url;
  let init: { method?: string; body?: string; headers?: Record<string, string> } = {};
  for (let step = 0; step < 4; step++) {
    const r = await s.raw(u, init);
    init = {};
    if (isPdf(r.bytes)) return r.bytes;
    const html = td(r.bytes);
    if (/Registration\/Login\.aspx/i.test(r.url)) throw new Error('The clerk session was not signed in.');
    // ViewEdocs.aspx returns a form that submits itself (hidden encId + view state); posting it back returns the PDF.
    const form = html.match(/<form[^>]+action=["']([^"']+)["'][^>]*>/i);
    if (form && /\.submit\(\)/.test(html) && /name=["']encId["']/i.test(html)) {
      u = new URL(decode(form[1]), r.url).toString();
      init = { method: 'POST', headers: FORM, body: enc(formFields(html)) };
      continue;
    }
    // The viewer page embeds the PDF in an iframe/embed/object, or links to it.
    const m = html.match(/<(?:iframe|embed)[^>]+src=["']([^"']+)["']/i)
      || html.match(/<object[^>]+data=["']([^"']+)["']/i)
      || html.match(/href=["']([^"']*(?:\.pdf|GetImage|ViewImage|ViewPdf|Document)[^"']*)["']/i)
      || html.match(/window\.(?:open|location(?:\.href)?)\s*[=(]\s*["']([^"']+)["']/i);
    if (!m) throw new Error(`The document viewer did not include a PDF (HTTP ${r.status}).`);
    u = new URL(decode(m[1]), r.url).toString();
  }
  throw new Error('Could not reach the PDF after several steps.');
}

/** Download several documents in one signed-in session (2 at a time). */
// Reuse one signed-in clerk session per server instance for up to 15 minutes, so a batch of deals
// doesn't sign in to the clerk site over and over.
let cached: { s: Session; at: number } | null = null;
async function session(fresh = false) {
  if (!fresh && cached && Date.now() - cached.at < 15 * 60 * 1000) return cached.s;
  cached = { s: await clerkLogin(), at: Date.now() };
  return cached.s;
}

export async function downloadClerkPdfs(files: string[]): Promise<ClerkPdf[]> {
  let s = await session();
  // Check the cached session is still signed in; sign in again if the clerk dropped it.
  if (cached && Date.now() - cached.at > 1000) {
    const probe = await s.req(HCLERK + 'RP.aspx');
    if (!/LOGOUT/i.test(probe.text)) s = await session(true);
  }
  const out: ClerkPdf[] = [];
  const queue = [...files];
  const lane = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      try {
        const d = await findDoc(s, file);
        if (!d) { out.push({ file, error: 'Not found on the clerk site.' }); continue; }
        if (!d.image) { out.push({ file, error: 'The clerk has no image for this document.' }); continue; }
        out.push({ file, bytes: await fetchPdf(s, d.image), pages: d.pages });
      } catch (e) {
        out.push({ file, error: (e as Error).name === 'TimeoutError' ? 'Timed out.' : (e as Error).message });
      }
    }
  };
  await Promise.all([lane(), lane()]);
  return out;
}
