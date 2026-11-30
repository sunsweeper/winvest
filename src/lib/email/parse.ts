// Turns one raw email (.eml) into the emails to file on a deal.
//
// - A normal email (CC'd to the deal address) is filed as it is.
// - An email forwarded inline (Gmail, Outlook, Apple Mail) is filed under the ORIGINAL sender,
//   date and subject, with the person who forwarded it noted. Its attachments come along.
// - An email forwarded "as attachment" (.eml inside) files each attached email on its own.
// No database or network here, so it can be tested on its own.
import PostalMime, { type Address, type Attachment, type Email } from 'postal-mime';
import { createHash } from 'node:crypto';

export interface ParsedFile {
  filename: string;
  contentType: string;
  content: Uint8Array;
  sha256: string;
  inline: boolean;
}

export interface ParsedEmail {
  dedupKey: string;
  messageId: string | null;
  inReplyTo: string | null;
  subject: string;
  fromName: string;
  fromAddress: string;
  toText: string;
  ccText: string;
  sentAt: string | null;
  isForward: boolean;
  forwardedBy: string | null;
  bodyText: string;
  bodyHtml: string | null;
  snippet: string;
  files: ParsedFile[];
}

const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const clean = (s: string | undefined | null) => (s || '').replace(/\s+/g, ' ').trim();

function flat(list: Address[] | Address | undefined): { name: string; address: string }[] {
  const arr = !list ? [] : Array.isArray(list) ? list : [list];
  return arr.flatMap(a => (a.group ? a.group : [a])).filter(a => a && (a.address || a.name)).map(a => ({ name: a.name || '', address: (a.address || '').toLowerCase() }));
}
const addrText = (list: Address[] | undefined) => flat(list).map(a => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ');

/** Plain text of an HTML body, for search and for emails sent as HTML only. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

function toBytes(c: Attachment['content']): Uint8Array {
  if (typeof c === 'string') return new TextEncoder().encode(c);
  return c instanceof Uint8Array ? c : new Uint8Array(c);
}

function extOf(mime: string) {
  const m: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'text/plain': 'txt', 'text/calendar': 'ics', 'message/rfc822': 'eml' };
  return m[mime] || 'bin';
}

// ── Inline forwards ────────────────────────────────────────────────
// The header block each mail program puts above a forwarded email.
const FWD_MARKERS = [
  /^-{5,}\s*Forwarded message\s*-{5,}\s*$/im,          // Gmail
  /^Begin forwarded message:\s*$/im,                     // Apple Mail
  /^-{3,}\s*Original Message\s*-{3,}\s*$/im,            // Outlook (older)
  /^_{10,}\s*$/m,                                         // Outlook / Outlook on the web
  /^-{5,}\s*Forwarded Message\s*-{5,}\s*$/im,          // Yahoo / others
];

export interface ForwardHeader { fromName: string; fromAddress: string; date: string; sentAt: string | null; subject: string; to: string; cc: string; body: string }

/**
 * Parses "Mon, Nov 30, 2026 at 9:15 AM", "Monday, November 30, 2026 9:15 AM" and RFC dates.
 * Forward headers carry no time zone, so `zone` (e.g. "-0600", taken from the forwarding email,
 * whose sender is usually in the same zone) is assumed, else UTC.
 */
export function parseLooseDate(s: string, zone?: string | null): string | null {
  const t = clean(s).replace(/\s+at\s+/i, ' ').replace(/^[A-Za-z]+,\s*/, '').replace(/\s*\([^)]*\)\s*$/, '');
  if (!t) return null;
  const d = new Date(/[+-]\d{4}$|GMT|UTC|Z$/.test(t) ? t : `${t} ${zone && /^[+-]\d{4}$/.test(zone) ? zone : 'UTC'}`);
  const d2 = isNaN(d.getTime()) ? new Date(t) : d;
  return isNaN(d2.getTime()) ? null : d2.toISOString();
}

function parseFromLine(v: string): { name: string; address: string } {
  const s = clean(v).replace(/\*/g, '');
  const angle = s.match(/^(.*?)<\s*([^>\s]+@[^>\s]+)\s*>/);
  if (angle) return { name: clean(angle[1]).replace(/^"|"$/g, ''), address: angle[2].toLowerCase() };
  const bracket = s.match(/^(.*?)\[mailto:([^\]\s]+)\]/i);
  if (bracket) return { name: clean(bracket[1]).replace(/^"|"$/g, ''), address: bracket[2].toLowerCase() };
  const bare = s.match(/[^\s<>"]+@[^\s<>"]+/);
  return { name: bare ? clean(s.replace(bare[0], '')).replace(/^"|"$/g, '') : s, address: bare ? bare[0].toLowerCase() : '' };
}

/** Finds the first forwarded-email header block in a text body. */
export function findForward(text: string): ForwardHeader | null {
  let best: { idx: number; len: number } | null = null;
  for (const re of FWD_MARKERS) {
    const m = re.exec(text);
    if (m && (best === null || m.index < best.idx)) best = { idx: m.index, len: m[0].length };
  }
  if (!best) return null;
  const after = text.slice(best.idx + best.len).replace(/^\s*\n/, '');
  const lines = after.split(/\r?\n/);
  const h: Record<string, string> = {};
  let i = 0;
  let last = '';
  for (; i < lines.length && i < 40; i++) {
    const line = lines[i].replace(/^>\s?/, '');
    if (!line.trim()) { if (Object.keys(h).length) { i++; break; } continue; }
    const m = line.match(/^\s*\*?(From|Date|Sent|Subject|To|Cc)\*?:\s*(.*)$/i);
    if (m) { last = m[1].toLowerCase(); h[last] = m[2]; continue; }
    if (last && /^\s+\S/.test(lines[i])) { h[last] += ' ' + line.trim(); continue; }
    if (Object.keys(h).length) break;
  }
  if (!h.from) return null;
  const from = parseFromLine(h.from);
  const date = h.date || h.sent || '';
  return {
    fromName: from.name, fromAddress: from.address, date, sentAt: parseLooseDate(date),
    subject: clean(h.subject), to: clean(h.to), cc: clean(h.cc), body: lines.slice(i).join('\n').trim(),
  };
}

const FWD_SUBJECT = /^\s*(fwd?|fw|tr|wg|rv)\s*:/i;

// ── Main ───────────────────────────────────────────────────────────
export async function parseRawEmail(raw: ArrayBuffer | Uint8Array, depth = 0): Promise<ParsedEmail[]> {
  const mail: Email = await PostalMime.parse(raw, { forceRfc822Attachments: true, attachmentEncoding: 'arraybuffer' });
  const sender = flat(mail.from)[0] || flat(mail.sender)[0] || { name: '', address: '' };
  const subject = clean(mail.subject);
  const html = mail.html || null;
  const text = (mail.text && mail.text.trim()) ? mail.text.replace(/\r\n/g, '\n').trim() : html ? htmlToText(html) : '';
  const messageId = mail.messageId ? mail.messageId.trim().toLowerCase() : null;

  const out: ParsedEmail[] = [];
  const files: ParsedFile[] = [];
  for (const a of mail.attachments) {
    const content = toBytes(a.content);
    if (a.mimeType === 'message/rfc822' && depth < 3) {
      // Forwarded as attachment: file the attached email itself
      try {
        const inner = await parseRawEmail(content, depth + 1);
        for (const e of inner) out.push({ ...e, isForward: true, forwardedBy: e.forwardedBy || sender.address || null });
        continue;
      } catch { /* not a readable email: keep it as a file */ }
    }
    const inline = !!a.related || (a.disposition === 'inline' && a.mimeType.startsWith('image/') && !!a.contentId);
    files.push({
      filename: clean(a.filename) || `attachment.${extOf(a.mimeType)}`,
      contentType: a.mimeType || 'application/octet-stream',
      content, sha256: sha256(content), inline,
    });
  }

  const zone = (mail.headers.find(h => h.key === 'date')?.value.match(/([+-]\d{4})\s*(\([^)]*\))?\s*$/) || [])[1] || null;
  const fwd = FWD_SUBJECT.test(subject) || /forwarded message|original message/i.test(text.slice(0, 4000)) ? findForward(text) : null;
  const realFiles = files.filter(f => !f.inline);
  // A wrapper that only carried attached emails (nothing typed, no other files) isn't filed itself
  const wrapperIsEmpty = out.length > 0 && !realFiles.length && text.replace(/\s+/g, '').length < 3;
  if (wrapperIsEmpty) return out;

  const base = {
    messageId,
    inReplyTo: mail.inReplyTo ? mail.inReplyTo.trim().toLowerCase() : null,
    toText: addrText(mail.to), ccText: addrText(mail.cc),
    bodyText: text, bodyHtml: html, files,
  };
  if (fwd) {
    const origSubject = fwd.subject || subject.replace(FWD_SUBJECT, '').trim();
    out.unshift({
      ...base,
      // Two people forwarding the same email give the same key, so it is filed once
      // Includes the original date, the whole body and the files, so a later email with the same
      // wording (e.g. "updated contract attached") is not mistaken for this one
      dedupKey: 'fwd:' + sha256([
        fwd.fromAddress, origSubject.toLowerCase(), clean(fwd.date).toLowerCase(), clean(fwd.body).toLowerCase(),
        realFiles.map(f => f.sha256).sort().join(','),
      ].join('|')),
      subject: origSubject,
      fromName: fwd.fromName, fromAddress: fwd.fromAddress,
      toText: fwd.to || base.toText, ccText: fwd.cc,
      sentAt: (fwd.date && parseLooseDate(fwd.date, zone)) || (mail.date && parseLooseDate(mail.date)) || null,
      isForward: true, forwardedBy: sender.address || null,
      snippet: clean(fwd.body || text).slice(0, 240),
    });
  } else {
    out.unshift({
      ...base,
      dedupKey: messageId ? 'mid:' + messageId : 'h:' + sha256([sender.address, subject, mail.date || '', text.slice(0, 2000)].join('|')),
      subject, fromName: sender.name, fromAddress: sender.address,
      sentAt: mail.date ? parseLooseDate(mail.date) : null,
      isForward: false, forwardedBy: null,
      snippet: clean(text).slice(0, 240),
    });
  }
  return out;
}

/**
 * The deal address part of an envelope recipient: "123-oak-st-k7f3+anything@deals.x.com" → "123-oak-st-k7f3".
 * Returns null when the domain isn't the deal-email domain (if one is configured).
 */
export function inboxLocalPart(recipient: string, domain?: string | null): string | null {
  const m = String(recipient || '').trim().toLowerCase().replace(/^<|>$/g, '').match(/^([^@\s]+)@([^@\s]+)$/);
  if (!m) return null;
  if (domain && m[2] !== domain.toLowerCase()) return null;
  return m[1].split('+')[0];
}
