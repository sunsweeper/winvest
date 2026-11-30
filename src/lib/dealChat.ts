// Server-side: turns the deals a person is allowed to see into a compact text block for the AI chat.
// Regular users never get admin-only money (it lives in deal_money, which only admins can read) and the
// money keys are stripped again here in case any are left on a deal.
import { MONEY_KEYS } from './dealModel';

type Obj = Record<string, unknown>;

// Bulky or useless for questions: checklists, links, internal ids, sync stamps.
const DROP = new Set(['cl', 'tc_checklist', 'google_drive', 'acq_rep_id', 'lead_source_id', 'checklist_tracking_from',
  'id', 'intake', 'geo_lat', 'geo_lng', 'geo_approx', 'hit_list_ids', 'sort_order']);
// Shown to admins only (spending on a deal).
const ADMIN_ONLY = new Set<string>([...MONEY_KEYS, 'expenses']);
const MAX_NOTE = 1500;

function clean(v: unknown): unknown {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'string') return v.length > MAX_NOTE ? v.slice(0, MAX_NOTE) + '…' : v;
  if (Array.isArray(v)) { const a = v.map(clean).filter(x => x !== undefined); return a.length ? a : undefined; }
  if (typeof v === 'object') {
    const o: Obj = {};
    for (const [k, x] of Object.entries(v as Obj)) { if (k === 'id') continue; const c = clean(x); if (c !== undefined) o[k] = c; }
    return Object.keys(o).length ? o : undefined;
  }
  return v;
}

export function dealsForChat(deals: Obj[], money: Record<string, Obj>, isAdmin: boolean) {
  return deals.map(d => {
    const out: Obj = {};
    const src: Obj = isAdmin ? { ...d, ...(money[String(d.id)] || {}) } : d;
    for (const [k, v] of Object.entries(src)) {
      if (DROP.has(k)) continue;
      if (!isAdmin && ADMIN_ONLY.has(k)) continue;
      const c = clean(v); if (c !== undefined) out[k] = c;
    }
    return JSON.stringify(out);
  }).join('\n');
}
