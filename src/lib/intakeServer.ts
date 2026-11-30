// Server half of the New Deal Intake Form: the signed link and the deal a submission creates.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { fmtPhone } from './intake';

export const INTAKE_RECORD = { collection: 'monthly', id: '__intake_form' } as const;

// ── Signed link (server only) ──
const secret = () => { const s = process.env.SUPABASE_SERVICE_ROLE_KEY; if (!s) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set'); return s; };
const sig = (keyId: string) => createHmac('sha256', secret()).update('winvest-intake:' + keyId).digest('base64url');
export const tokenFor = (keyId: string) => `${keyId}.${sig(keyId)}`;
export const newKeyId = () => 'fk_' + Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString('base64url');
/** The key id inside a token, if its signature is right */
export function keyOf(token: unknown): string | null {
  const m = /^([A-Za-z0-9_-]{4,64})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''));
  if (!m) return null;
  const a = Buffer.from(m[2]), b = Buffer.from(sig(m[1]));
  return a.length === b.length && timingSafeEqual(a, b) ? m[1] : null;
}
export const linkFor = (origin: string, keyId: string) => `${origin}/intake#t=${tokenFor(keyId)}`;

/** Deal id from the submission id, so a retried submission can never add the deal twice */
export const dealIdFor = (submissionId: string) => 'in' + createHmac('sha256', 'winvest-intake-deal').update(submissionId).digest('hex').slice(0, 18);

/** The deal a submission creates (same shape the old form produced) */
/** Fingerprint of what the rep typed, so a re-sent submission id can be told apart from a different deal */
export const fieldsPrint = (v: Record<string, string>) => createHash('sha256').update(JSON.stringify(Object.keys(v).sort().map(k => [k, v[k]]))).digest('hex').slice(0, 32);
export function buildDeal(v: Record<string, string>, rep: { id: string; name: string }, meta: { keyId: string; submissionId: string; now: string }) {
  const num = (s: string) => (s ? Number(s.replace(/[,\s$]/g, '')) : '');
  return {
    id: dealIdFor(meta.submissionId), stage: v.stage, address: v.address.trim(), occupancy: v.occupancy || '', deal_type: v.deal_type || '',
    lead_source: v.lead_source || '', google_drive: v.google_drive || '', seller_name: v.seller_name.trim(), owner_name2: v.owner_name2 || '',
    phone: fmtPhone(v.phone), phone2: v.phone2 ? fmtPhone(v.phone2) : '', email: v.email || '', email2: v.email2 || '',
    signing_date: v.signing_date, closing_date: v.closing_date, inspection_end_date: v.inspection_end_date || '',
    contract_price: num(v.contract_price), arv: num(v.arv), repair_estimate: num(v.repair_estimate), mortgage_balance: num(v.mortgage_balance),
    notes: v.notes || '', acq_rep_id: rep.id, acquisition: rep.name, created_at: meta.now, updated_at: meta.now,
    stage_history: [{ stage: v.stage, at: meta.now, by: `Intake form (${rep.name})` }],
    intake: { form_key_id: meta.keyId, submitted_at: meta.now, submission_id: meta.submissionId, fields_fp: fieldsPrint(v), acquisition_rep: rep.name, acquisition_rep_id: rep.id },
  };
}
