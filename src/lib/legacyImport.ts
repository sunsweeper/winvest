// Turns the old tracker's JSON export into rows for the new database.
// Deals keep every field (stored whole); the other lists become `records` rows by collection.
// Nothing is dropped: the untouched file is saved in `imports` as well.

export interface LegacyExport {
  exported_at?: string;
  deals?: Record<string, unknown>[];
  deleted_deals?: Record<string, string>;
  [key: string]: unknown;
}

export interface ImportPlan {
  deals: { id: string; data: Record<string, unknown>; sort_order: number | null; created_at: string | null }[];
  records: { collection: string; id: string; data: Record<string, unknown> }[];
  summary: Record<string, number | string>;
  warnings: string[];
}

// Lists of objects that have (or get) an id
const LIST_COLLECTIONS = ['roster', 'lead_sources', 'vendors', 'platforms', 'buyers', 'title_contacts', 'tc_todos', 'channels', 'winfin', 'transfers', 'recurring'];
// Objects keyed by something meaningful (date::person, YYYY-MM)
const KEYED_COLLECTIONS = ['va_kpi', 'acq_kpi', 'monthly'];
// Plain lists of names
const NAME_LISTS = ['va_names', 'acq_names'];

const UPPER = (v: unknown) => String(v ?? '').trim().toUpperCase();

export function planImport(file: LegacyExport): ImportPlan {
  const warnings: string[] = [];
  const summary: Record<string, number | string> = { exported_at: String(file.exported_at || '') };

  if (!Array.isArray(file.deals)) throw new Error('This file has no "deals" list. Is it a Winvestment JSON export?');

  const deleted = new Set(Object.keys(file.deleted_deals || {}));
  const seen = new Set<string>();
  const deals: ImportPlan['deals'] = [];
  for (const raw of file.deals) {
    const id = String(raw.id ?? '').trim();
    if (!id) { warnings.push(`Skipped a deal with no id (${String(raw.address || 'no address')})`); continue; }
    if (deleted.has(id)) { warnings.push(`Skipped deal ${id}: it is marked deleted in the export`); continue; }
    if (seen.has(id)) { warnings.push(`Skipped duplicate deal id ${id}`); continue; }
    seen.add(id);
    const data = { ...raw, id, stage: UPPER(raw.stage) };
    const so = Number(raw.sort_order);
    const created = typeof raw.created_at === 'string' && !isNaN(Date.parse(raw.created_at)) ? raw.created_at : null;
    deals.push({ id, data, sort_order: Number.isFinite(so) ? so : null, created_at: created });
    if (!raw.deal_type) warnings.push(`Deal ${String(raw.address || id)} has no deal type`);
  }
  summary.deals = deals.length;

  const records: ImportPlan['records'] = [];
  for (const c of LIST_COLLECTIONS) {
    const list = file[c];
    if (!Array.isArray(list)) continue;
    list.forEach((item, i) => {
      if (item && typeof item === 'object') {
        const o = item as Record<string, unknown>;
        records.push({ collection: c, id: String(o.id ?? `${c}-${i + 1}`), data: o });
      } else {
        records.push({ collection: c, id: `${c}-${i + 1}`, data: { value: item } });
      }
    });
    summary[c] = list.length;
  }
  for (const c of KEYED_COLLECTIONS) {
    const obj = file[c];
    if (!obj || typeof obj !== 'object') continue;
    const entries = Object.entries(obj as Record<string, unknown>);
    entries.forEach(([k, v]) => records.push({ collection: c, id: k, data: (v && typeof v === 'object' ? v : { value: v }) as Record<string, unknown> }));
    summary[c] = entries.length;
  }
  for (const c of NAME_LISTS) {
    const list = file[c];
    if (!Array.isArray(list)) continue;
    records.push({ collection: 'settings', id: c, data: { names: list } });
  }
  if (file.report_settings && typeof file.report_settings === 'object') {
    records.push({ collection: 'monthly', id: '__report_settings', data: file.report_settings as Record<string, unknown> });
  }

  const known = new Set(['exported_at', 'deals', 'deleted_deals', 'va_kpi_deleted', 'acq_kpi_deleted', 'report_settings', ...LIST_COLLECTIONS, ...KEYED_COLLECTIONS, ...NAME_LISTS]);
  const unknown = Object.keys(file).filter(k => !known.has(k));
  if (unknown.length) warnings.push(`Kept in the saved file but not loaded yet: ${unknown.join(', ')}`);

  return { deals, records, summary, warnings };
}
