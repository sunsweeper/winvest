// New Deal Intake Form: one permanent link for all acquisition reps (like the old app's /intake page).
// The link carries a signed form key in its #fragment. The key id lives in the admin-only monthly record
// "__intake_form"; replacing the link writes a new key id, so the old link stops working at once.
export const STAGES = ['HOT', 'WARM', 'COLD', 'ATTENTION', 'PENDING', 'MEMO FILED', 'PENDING PHOTOS', 'MLS', 'LIS PENDENS', 'CLOSED', 'DEAD'];
export const BLOCKED_STAGES = ['CLOSED', 'DEAD'];
export const BLOCKED_MSG = 'Please create or update CLOSED and DEAD deals inside the main system.';
export const OCCUPANCY = ['Unknown', 'Vacant', 'Occupied', 'Tenant Occupied'];
export const DEAL_TYPES = ['Wholesale', 'Novation', 'Sub 2', 'Sub 2 Novation', 'Creative Financing'];
export const LEAD_SOURCES = ['Meta Ads', 'PPL', 'TV Ads', 'Cold Calling', 'Cold Texting', 'Email Outreach', 'TikTok', 'SEO', 'Referral', 'Other'];
export const FIELDS = ['stage', 'address', 'occupancy', 'deal_type', 'lead_source', 'google_drive', 'seller_name', 'owner_name2', 'phone', 'phone2',
  'email', 'email2', 'signing_date', 'closing_date', 'inspection_end_date', 'acquisition_id', 'contract_price', 'arv', 'repair_estimate', 'mortgage_balance', 'notes'] as const;
export type Field = typeof FIELDS[number];
export const REQUIRED: Partial<Record<Field, string>> = { stage: 'Stage', address: 'Property Address', seller_name: 'Seller Name', phone: 'Seller Phone Number',
  signing_date: 'Signed Date', closing_date: 'Closing Date on Contract', acquisition_id: 'Acquisition' };
export const MONEY: Field[] = ['contract_price', 'arv', 'repair_estimate', 'mortgage_balance'];
const MAX: Partial<Record<Field, number>> = { address: 200, google_drive: 500, seller_name: 120, owner_name2: 120, email: 254, email2: 254, notes: 5000 };

export const digits10 = (v: string) => { let d = v.replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d; };
export const fmtPhone = (v: string) => { const d = digits10(v).slice(0, 10);
  return !d ? '' : d.length <= 3 ? '(' + d : d.length <= 6 ? `(${d.slice(0, 3)}) ${d.slice(3)}` : `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`; };
const isYmd = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z'));

/** Same checks as the old form; used in the browser and again on the server. Returns { field: message }. */
export function validate(v: Record<string, string>): Record<string, string> {
  const errs: Record<string, string> = {};
  (Object.keys(REQUIRED) as Field[]).forEach(f => { if (!String(v[f] || '').trim()) errs[f] = REQUIRED[f] + ' is required'; });
  if (v.stage && !STAGES.includes(v.stage)) errs.stage = 'Choose a stage from the list';
  if (BLOCKED_STAGES.includes(v.stage)) errs.stage = BLOCKED_MSG;
  (['phone', 'phone2'] as const).forEach(f => { if (v[f] && !errs[f]) { const d = digits10(v[f]); if (d.length !== 10 || /^[01]/.test(d)) errs[f] = 'Enter a 10-digit US phone number'; } });
  (['email', 'email2'] as const).forEach(f => { if (v[f] && !/^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/.test(v[f])) errs[f] = 'Enter a valid email address'; });
  if (v.google_drive && !/^https:\/\/(drive|docs)\.google\.com\//i.test(v.google_drive)) errs.google_drive = 'Paste the https://drive.google.com/… folder link';
  MONEY.forEach(f => { if (v[f] && !/^\d{1,10}(\.\d{1,2})?$/.test(v[f].replace(/[,\s$]/g, ''))) errs[f] = 'Enter an amount in dollars'; });
  (['signing_date', 'closing_date', 'inspection_end_date'] as const).forEach(f => { if (v[f] && !errs[f] && !isYmd(v[f])) errs[f] = 'Enter a valid date'; });
  if (v.occupancy && !OCCUPANCY.includes(v.occupancy)) errs.occupancy = 'Choose from the list';
  if (v.deal_type && !DEAL_TYPES.includes(v.deal_type)) errs.deal_type = 'Choose from the list';
  if (v.lead_source && !LEAD_SOURCES.includes(v.lead_source)) errs.lead_source = 'Choose from the list';
  (Object.keys(MAX) as Field[]).forEach(f => { if (String(v[f] || '').length > MAX[f]!) errs[f] = `Keep this under ${MAX[f]} characters`; });
  return errs;
}

