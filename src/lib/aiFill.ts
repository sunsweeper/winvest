// "AI Auto-Fill from Text": the deal fields Claude may fill from pasted text (emails, notes, contract summaries).
// Money the admins keep to themselves (fees, profit, split, financing) is never filled here.
export const DEAL_TYPES_AI = ['Wholesale', 'Novation', 'Sub 2', 'Sub 2 Novation', 'Creative Financing'];
export const OCCUPANCY_AI = ['VACANT', 'OCCUPIED', 'TENANT OCCUPIED'];
export const AI_FIELDS: { k: string; label: string; kind: 'text' | 'date' | 'money' | 'phone' | 'email' | 'enum'; opts?: string[]; hint?: string }[] = [
  { k: 'address', label: 'Property Address', kind: 'text', hint: 'Full street address with city, state and zip, e.g. "123 Main St, Austin, TX 78701"' },
  { k: 'occupancy', label: 'Occupancy', kind: 'enum', opts: OCCUPANCY_AI },
  { k: 'deal_type', label: 'Exit / Deal Type', kind: 'enum', opts: DEAL_TYPES_AI },
  { k: 'lead_source', label: 'Lead Source', kind: 'text', hint: 'Only if the text says where the lead came from (e.g. Meta Ads, PPL, Referral, Cold Calling)' },
  { k: 'seller_name', label: 'Seller Name', kind: 'text' },
  { k: 'owner_name2', label: 'Co-Owner / Spouse', kind: 'text' },
  { k: 'phone', label: 'Seller Phone #', kind: 'phone' },
  { k: 'phone2', label: 'Secondary Phone #', kind: 'phone' },
  { k: 'email', label: 'Seller Email', kind: 'email' },
  { k: 'email2', label: 'Co-Owner Email', kind: 'email' },
  { k: 'signing_date', label: 'Signed Date', kind: 'date', hint: 'Date the purchase contract with the seller was signed' },
  { k: 'closing_date', label: 'Closing Date On Contract', kind: 'date' },
  { k: 'closing_date_buyer', label: 'Closing Date with Buyer', kind: 'date' },
  { k: 'inspection_end_date', label: 'Inspection Period End', kind: 'date', hint: 'Last day of the option / inspection period' },
  { k: 'contract_price', label: 'Contract Price ($)', kind: 'money', hint: 'Price we pay the seller' },
  { k: 'emd_amount', label: 'EMD Amount ($)', kind: 'money' },
  { k: 'arv', label: 'ARV ($)', kind: 'money' },
  { k: 'repair_estimate', label: 'Repair Estimate ($)', kind: 'money' },
  { k: 'mortgage_balance', label: 'Mortgage Balance ($)', kind: 'money' },
  { k: 'title_company', label: 'Title Company', kind: 'text' },
  { k: 'title_officer', label: 'Title Officer', kind: 'text' },
  { k: 'title_phone', label: 'Title Phone', kind: 'phone' },
  { k: 'title_email', label: 'Title Email', kind: 'email' },
  { k: 'partner_name', label: 'Partner / Agent Name', kind: 'text' },
  { k: 'partner_phone', label: 'Partner Phone', kind: 'phone' },
];
export const MAX_TEXT = 20000;

const fmtPhone = (v: string) => { let d = v.replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : ''; };

/** Keep only well-formed values, in the shapes the deal form uses. Returns { field: value } */
export function cleanResult(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  AI_FIELDS.forEach(f => {
    const v = raw[f.k];
    if (v == null) return;
    let s = String(v).trim();
    if (!s) return;
    if (f.kind === 'date') { if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + 'T00:00:00Z'))) return; }
    else if (f.kind === 'money') { s = s.replace(/[$,\s]/g, ''); if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return; }
    else if (f.kind === 'phone') { s = fmtPhone(s); if (!s) return; }
    else if (f.kind === 'email') { if (!/^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/.test(s)) return; }
    else if (f.kind === 'enum') { const hit = f.opts!.find(o => o.toLowerCase() === s.toLowerCase()); if (!hit) return; s = hit; }
    else s = s.slice(0, 300);
    out[f.k] = s;
  });
  return out;
}
