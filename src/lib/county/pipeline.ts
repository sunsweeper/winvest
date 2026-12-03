'use client';
// Client helpers for the County tab. The workup itself runs on the server (see workup.ts); this only starts it.
import type { CountyResult } from './fetchers';

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Something went wrong (${r.status}).`), { status: r.status, body: j });
  return j;
}

/** Start the background workup (pull → PDFs → AI read → payoff). Safe to call twice: a running workup is not restarted. */
export const startRun = (dealId: string, opts: { county?: 'harris' | 'dallas'; skipPull?: boolean; retry?: boolean } = {}) =>
  post('/api/county-records/run', { dealId, ...opts }) as Promise<{ started: boolean; running?: boolean }>;

/** Attach clerk PDFs by hand, in batches of 4. Returns the updated result. */
export async function attachFiles(dealId: string, files: string[], base: CountyResult, onBatch?: (r: CountyResult, done: number) => void) {
  let cur = base;
  for (let i = 0; i < files.length; i += 4) {
    const j = await post('/api/county-records/attach', { dealId, files: files.slice(i, i + 4) });
    cur = { ...cur, attachments: j.attachments, attachErrors: j.attachErrors };
    onBatch?.(cur, Math.min(files.length, i + 4));
  }
  return cur;
}
