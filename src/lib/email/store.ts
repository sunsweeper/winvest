// Files one received email: reads the raw .eml from storage, works out the deal from the address
// it was sent to, and saves the email(s) and attachments. Server only (service role).
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseRawEmail, inboxLocalPart, type ParsedFile } from './parse';
import { fileText } from './fileText';

export const BUCKET = 'deal-emails';

/** The domain deal addresses live on, e.g. deals.example.com. Empty = accept any domain. */
export const inboundDomain = () => (process.env.NEXT_PUBLIC_INBOUND_EMAIL_DOMAIN || '').trim().toLowerCase();

export interface FileResult { status: 'filed' | 'duplicate' | 'unfiled'; dealId: string | null; emails: number }

export async function fileInbound(db: SupabaseClient, inboundId: number): Promise<FileResult> {
  const { data: row, error } = await db.from('email_inbound').select('id, envelope_to, raw_path').eq('id', inboundId).single();
  if (error || !row) throw new Error(`Delivery ${inboundId} not found`);
  if (!row.raw_path) throw new Error('No raw email stored for this delivery');

  const { data: blob, error: dlErr } = await db.storage.from(BUCKET).download(row.raw_path);
  if (dlErr || !blob) throw new Error(`Could not read the stored email: ${dlErr?.message || 'missing'}`);
  const raw = new Uint8Array(await blob.arrayBuffer());

  // Which deal? The envelope recipient is the deal address this copy was delivered to.
  const local = inboxLocalPart(row.envelope_to || '', inboundDomain() || null);
  let dealId: string | null = null;
  if (local) {
    const { data: inbox } = await db.from('deal_inboxes').select('deal_id').eq('local_part', local).maybeSingle();
    dealId = inbox?.deal_id ?? null;
  }

  const parsed = await parseRawEmail(raw);
  let filed = 0;
  for (const e of parsed) {
    // Already on this deal? (same Message-ID, or the same email forwarded twice)
    let dupQ = db.from('deal_emails').select('id').eq('dedup_key', e.dedupKey);
    dupQ = dealId ? dupQ.eq('deal_id', dealId) : dupQ.is('deal_id', null);
    const { data: dup } = await dupQ.maybeSingle();
    if (dup) continue;

    const { data: ins, error: insErr } = await db.from('deal_emails').insert({
      deal_id: dealId,
      inbound_id: inboundId,
      dedup_key: e.dedupKey,
      message_id: e.messageId,
      in_reply_to: e.inReplyTo,
      subject: e.subject,
      from_name: e.fromName,
      from_address: e.fromAddress,
      to_text: e.toText,
      cc_text: e.ccText,
      sent_at: e.sentAt,
      is_forward: e.isForward,
      forwarded_by: e.forwardedBy,
      body_text: e.bodyText.replace(/\u0000/g, ''),
      body_html: e.bodyHtml ? e.bodyHtml.replace(/\u0000/g, '') : null,
      snippet: e.snippet,
    }).select('id').single();
    if (insErr) {
      if (insErr.code === '23505') continue; // a copy arriving at the same moment won the race
      throw new Error(`Could not save the email: ${insErr.message}`);
    }

    try {
      for (const f of e.files) await saveFile(db, ins.id, f);
    } catch (err) {
      // Leave nothing half-filed, so filing it again later starts clean
      await db.from('deal_emails').delete().eq('id', ins.id);
      throw err;
    }
    filed++;
  }

  const status: FileResult['status'] = !dealId ? 'unfiled' : filed ? 'filed' : 'duplicate';
  return { status, dealId, emails: filed };
}

async function saveFile(db: SupabaseClient, emailId: string, f: ParsedFile) {
  const path = `files/${f.sha256}`;
  // Stored once by content; the same PDF on ten emails takes the space of one
  const { error: upErr } = await db.storage.from(BUCKET).upload(path, f.content, { contentType: f.contentType, upsert: false });
  if (upErr && !/exist|duplicate/i.test(upErr.message)) throw new Error(`Could not store ${f.filename}: ${upErr.message}`);
  const text = f.inline ? null : await fileText(f.content, f.contentType, f.filename);
  const { error: fErr } = await db.from('deal_email_files').insert({
    email_id: emailId, filename: f.filename, content_type: f.contentType, size_bytes: f.content.byteLength,
    sha256: f.sha256, storage_path: path, inline: f.inline, text_content: text,
  });
  if (fErr) throw new Error(`Could not save ${f.filename}: ${fErr.message}`);
}

/** Constant-time check of the shared secret the email worker sends. */
export function workerAuthorized(req: Request): boolean {
  const secret = process.env.INBOUND_EMAIL_SECRET || '';
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (secret.length < 24 || got.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i++) diff |= secret.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
