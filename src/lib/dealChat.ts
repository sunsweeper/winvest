// Server-side: turns the deals a person is allowed to see into a compact text block for the AI chat.
// Regular users never get admin-only money (it lives in deal_money, which only admins can read), and each gets
// one side of the price only (deal_private). The keys are stripped again here in case any are left on a deal.
import { CONTRACT_KEYS, DISPO_KEYS, MONEY_KEYS, type PriceView } from './dealModel';

type Obj = Record<string, unknown>;

// Bulky or useless for questions: checklists, links, internal ids, sync stamps.
const DROP = new Set(['cl', 'tc_checklist', 'google_drive', 'acq_rep_id', 'lead_source_id', 'checklist_tracking_from',
  'id', 'intake', 'geo_lat', 'geo_lng', 'geo_approx', 'hit_list_ids', 'sort_order', 'tc_history', 'dispo_history', 'updated_at']);
// Never shown to a regular user. Deal expenses are not here: every user sees and enters them on the deal.
const ADMIN_ONLY = new Set<string>([...MONEY_KEYS]);
const HIDDEN: Record<PriceView, Set<string>> = {
  all: new Set(),
  dispo: new Set([...ADMIN_ONLY, ...CONTRACT_KEYS]),
  contract: new Set([...ADMIN_ONLY, ...DISPO_KEYS]),
};
const MAX_NOTE = 400;
const ISO = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}/;

function clean(v: unknown): unknown {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'string') {
    const iso = v.match(ISO); if (iso) return iso[1];   // timestamps → dates: plenty for questions, far fewer tokens
    const t = v.replace(/\s+/g, ' ').trim();
    return t.length > MAX_NOTE ? t.slice(0, MAX_NOTE) + '…' : t;
  }
  if (Array.isArray(v)) { const a = v.map(clean).filter(x => x !== undefined); return a.length ? a : undefined; }
  if (typeof v === 'object') {
    const o: Obj = {};
    for (const [k, x] of Object.entries(v as Obj)) { if (k === 'id') continue; const c = clean(x); if (c !== undefined) o[k] = c; }
    return Object.keys(o).length ? o : undefined;
  }
  return v;
}

export function dealsForChat(deals: Obj[], money: Record<string, Obj>, view: PriceView) {
  const hide = HIDDEN[view];
  return deals.map(d => {
    const out: Obj = {};
    const src: Obj = { ...d, ...(money[String(d.id)] || {}) };
    for (const [k, v] of Object.entries(src)) {
      if (DROP.has(k)) continue;
      if (hide.has(k)) continue;
      if (k === 'stage_history' && Array.isArray(v)) {   // "PENDING 2026-11-18" instead of full objects
        const h = v.map(x => { const o = x as Obj; const at = String(o.at || '').slice(0, 10); return o.stage ? `${o.stage}${at ? ' ' + at : ''}` : ''; }).filter(Boolean);
        if (h.length) out[k] = h;
        continue;
      }
      const c = clean(v); if (c !== undefined) out[k] = c;
    }
    return JSON.stringify(out);
  }).join('\n');
}
